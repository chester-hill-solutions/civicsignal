from datetime import datetime, timezone
from hashlib import sha256
import io
import json
import math
import os
from pathlib import Path
import secrets
import shlex
import subprocess
import sys
import tarfile
import time
import tomllib
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent
NAME = "civicsignal-stage-par14-imac-notices"
WEEKLY = "0 21 * * SUN"
PORT = 47314
UNITS = ("civicsignal-par14-collector.service", "civicsignal-par14-connector.service")
REMOTE_DIR = ".local/share/civicsignal-par14-notices"
STATE = ROOT / "deployment.json"
CONFIG = ROOT / "wrangler.json"
CF_BIN = "cloudflared-linux-amd64"
CF_HASH = "56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf"
REPO = Path(os.environ.get("CIVICSIGNAL_REPO_ROOT", "/Users/ladmin/WebProjects/civicsignal"))
ACCOUNT = json.loads((REPO / "services/committee-replay/wrangler.jsonc").read_text())["account_id"]
ENV = {**os.environ, "CLOUDFLARE_ACCOUNT_ID": ACCOUNT, "WRANGLER_SEND_METRICS": "false",
       "WRANGLER_LOG_PATH": str(ROOT / "wrangler.log")}
SSH = ["ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
       "-o", "ConnectTimeout=7", "nathaniel"]


def now():
    return datetime.now(timezone.utc).isoformat()


def save(path, value):
    temporary = path.with_suffix(".next")
    with open(temporary, "w", opener=lambda pathname, flags: os.open(pathname, flags, 0o600)) as file:
        json.dump(value, file, indent=2)
        file.write("\n")
    temporary.replace(path)


def run(args, data=None, timeout=50):
    value = subprocess.run(args, input=data, capture_output=True, cwd=ROOT, env=ENV, timeout=timeout)
    if value.returncode:
        instruction = " ".join(args[:3])
        raise RuntimeError(f"{instruction}: {value.stderr.decode(errors='replace')[-1000:]}")
    return value.stdout.decode()


def cf(*words, body=None):
    params = ["--body", json.dumps(body)] if body is not None else []
    data = run(["cf", *words, *params, "--profile", "default"])
    return json.loads(data) if data.strip() else None


def shell(remote, data=None):
    return run([*SSH, "sh -c " + shlex.quote(remote)], data, timeout=70)


def api(path):
    with (Path.home()/".wrangler/config/default.toml").open("rb") as stream:
        token = tomllib.load(stream)["oauth_token"]
    request = urllib.request.Request(f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/{path}",
                    headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response)["result"]


def make_unit(command, label, after=""):
    return (f"[Unit]\nDescription=CivicSignal PAR-14 {label}\n{after}"
            "[Service]\nType=simple\nUMask=0077\nNoNewPrivileges=yes\n"
            f"WorkingDirectory=%h/{REMOTE_DIR}\nExecStart={command}\nRestart=on-failure\nRestartSec=5\n"
            "[Install]\nWantedBy=default.target\n")


def bundle(tunnel_token, relay_token):
    if sha256((ROOT / CF_BIN).read_bytes()).hexdigest() != CF_HASH:
        raise RuntimeError("Pinned connector checksum changed")
    contents = {
        "collector-service.py": (ROOT/"collector-service.py").read_bytes(),
        "cloudflared": (ROOT/CF_BIN).read_bytes(),
        "tunnel-token": tunnel_token.encode(),
        "relay-token": relay_token.encode(),
        UNITS[0]: make_unit(f"/usr/bin/python3 -B %h/{REMOTE_DIR}/collector-service.py", "loopback collector").encode(),
        UNITS[1]: make_unit(f"%h/{REMOTE_DIR}/cloudflared tunnel --no-autoupdate --protocol quic run --token-file %h/{REMOTE_DIR}/tunnel-token",
                           "private connector", f"After={UNITS[0]}\n").encode(),
    }
    contents.update({str(file.relative_to(ROOT)): file.read_bytes()
                     for file in (ROOT/"scripts").rglob("*.py")})
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w:gz") as stream:
        for name, data in contents.items():
            header = tarfile.TarInfo(name)
            header.size = len(data)
            header.mode = 0o700 if name == "cloudflared" else 0o600
            stream.addfile(header, io.BytesIO(data))
    return archive.getvalue()


def prepare_config(service_id, bootstrap=None, enabled=False):
    schedules = [WEEKLY] if enabled else []
    variables = {}
    if bootstrap:
        schedules.append(bootstrap["cron"])
        variables = {"BOOTSTRAP_CRON": bootstrap["cron"], "BOOTSTRAP_TIME": str(bootstrap["scheduledTime"])}
    workflow = {"name": NAME, "binding": "NOTICES", "class_name": "CommitteeNotices"}
    if schedules:
        workflow["schedules"] = schedules
    return {
        "name": NAME, "account_id": ACCOUNT, "main": "worker.ts", "compatibility_date": "2026-12-03",
        "workers_dev": False, "preview_urls": False, "triggers": {"crons": []},
        "observability": {"enabled": True},
        "vars": variables,
        "vpc_services": [{"binding": "IMAC", "service_id": service_id, "remote": True}],
        "r2_buckets": [{"binding": "ARCHIVE", "bucket_name": "civicsignal-stage-weekly"}],
        "workflows": [workflow],
    }


def deploy():
    run(["wrangler", "deploy", "--config", str(CONFIG), "--dry-run", "--outdir", str(ROOT/"build")])
    output = run(["wrangler", "deploy", "--config", str(CONFIG)], timeout=95)
    (ROOT/"deploy.log").write_text(output)
    return output


def verify_worker():
    base = f"workers/scripts/{NAME}"
    privacy = api(f"{base}/subdomain")
    schedules = api(f"{base}/schedules")["schedules"]
    bindings = {row["name"]: row["type"] for row in api(f"{base}/settings")["bindings"]}
    if privacy["enabled"] or privacy["previews_enabled"] or schedules:
        raise RuntimeError("The Workflow-only deployment was exposed or received Worker-level cron")
    required = {"IMAC": "vpc_service", "ARCHIVE": "r2_bucket", "NOTICES": "workflow", "RELAY_TOKEN": "secret_text"}
    if any(bindings.get(name) != kind for name, kind in required.items()):
        raise RuntimeError("Private Worker bindings changed")
    workflow = cf("workflows", "get", NAME)
    assert workflow["script_name"] == NAME
    return {"worker": NAME, "private": True, "workflow": workflow}


def install():
    if STATE.exists():
        raise RuntimeError("Existing deployment record. Recover or inspect it before setup.")
    marker = secrets.token_hex(12)
    state = {"name": NAME, "ownerMarker": marker, "createdAt": now(), "stage": "starting"}
    save(STATE, state)
    try:
        for tunnel in cf("tunnels", "list", "--name", NAME, "--is-deleted", "false"):
            if tunnel["name"] == NAME:
                raise RuntimeError("A tunnel already exists under the recurring job name")
        if any(service["name"] == NAME for service in cf("workers-vpc", "services", "list")):
            raise RuntimeError("A VPC service already exists under the recurring job name")
        try:
            api(f"workers/scripts/{NAME}/settings")
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise
        else:
            raise RuntimeError("A Worker already exists under the recurring job name")
        shell(f'set -eu; root="$HOME/{REMOTE_DIR}"; units="$HOME/.config/systemd/user"; '
              f'test ! -e "$root"; test ! -e "$units/{UNITS[0]}"; test ! -e "$units/{UNITS[1]}"; '
              'test "$(loginctl show-user "$USER" -p Linger --value)" = yes')
        tunnel = cf("tunnels", "create", body={"name": NAME, "config_src": "cloudflare"})
        state["tunnelId"] = tunnel["id"]
        save(STATE, state)
        service = cf("workers-vpc", "services", "create", body={
            "name": NAME, "type": "http", "http_port": PORT,
            "host": {"ipv4": "127.0.0.1", "network": {"tunnel_id": state["tunnelId"]}},
        })
        state["serviceId"] = service["service_id"]
        save(STATE, state)
        token = cf("tunnels", "token", "get", state["tunnelId"])
        relay = secrets.token_urlsafe(42)
        assert isinstance(token, str) and len(token) > 80
        binary = bundle(token, relay)
        installer = f'''set -eu
umask 077
root="$HOME/{REMOTE_DIR}"
units="$HOME/.config/systemd/user"
mkdir -p "$HOME/.local/share" "$units"
test ! -e "$units/{UNITS[0]}" && test ! -e "$units/{UNITS[1]}"
mkdir "$root"
printf '%s\\n' {marker} > "$root/deployment-owner"
tar xzf - -C "$root"
"$root/cloudflared" --version
/usr/bin/python3 -B "$root/scripts/committee-notices.py" --help >/dev/null
mv "$root/{UNITS[0]}" "$root/{UNITS[1]}" "$units/"
systemctl --user daemon-reload
systemctl --user enable --now {UNITS[0]} {UNITS[1]}
'''
        state["remoteInstallStarted"] = True
        save(STATE, state)
        run_result = shell(installer, binary)
        if "2026.11.2" not in run_result:
            raise RuntimeError("Unexpected iMac connector version")
        finish_install(state, relay)
    except BaseException as error:
        state["error"] = str(error)
        save(STATE, state)
        raise


def finish_install(state, relay):
    health_script = f'''set -eu
root="$HOME/{REMOTE_DIR}"
systemctl --user is-active {UNITS[0]} {UNITS[1]}
systemctl --user is-enabled {UNITS[0]} {UNITS[1]}
/usr/bin/python3 - "$root" <<'PY'
import json, sys
from pathlib import Path
from urllib.request import ProxyHandler, Request, build_opener
token = (Path(sys.argv[1]) / "relay-token").read_text().strip()
request = Request("http://127.0.0.1:{PORT}/health", headers={{"Authorization": "Bearer " + token}})
with build_opener(ProxyHandler({{}})).open(request, timeout=4) as result:
    assert json.load(result) == {{"service":"civicsignal-par14-notices","session":"45-1"}}
print("iMac authenticated loopback health passed")
PY
'''
    for attempt in range(8):
        try:
            health = shell(health_script)
            check = cf("tunnels", "get", state["tunnelId"])
            if check["status"] in {"healthy", "degraded"} and cf("tunnels", "connections", "list", "--tunnel-id", state["tunnelId"]):
                break
        except RuntimeError:
            if attempt == 7:
                raise
        time.sleep(3)
    else:
        raise RuntimeError("Cloudflare did not observe a live iMac tunnel connector")
    assert health.rstrip().endswith("iMac authenticated loopback health passed")
    state["iMacHealth"] = True
    state["tunnelConnected"] = True
    save(STATE, state)
    save(CONFIG, prepare_config(state["serviceId"]))
    state["workerInstallStarted"] = True
    save(STATE, state)
    deploy()
    run(["wrangler", "secret", "put", "RELAY_TOKEN", "--config", str(CONFIG)], (relay + "\n").encode())
    state["readback"] = verify_worker()
    state.pop("error", None)
    state["stage"] = "ready"
    save(STATE, state)
    print(json.dumps({"stage": state["stage"], "private": True, "residentService": "healthy"}))


def resume():
    state = json.loads(STATE.read_text())
    if state["stage"] != "starting" or not state.get("remoteInstallStarted"):
        raise RuntimeError("Remote services are not in resumable setup state")
    marker = state["ownerMarker"]
    relay = shell(f'set -eu; root="$HOME/{REMOTE_DIR}"; '
                  f'test "$(cat "$root/deployment-owner")" = {marker}; cat "$root/relay-token"').strip()
    finish_install(state, relay)


def activate(bootstrap, recovery=False):
    state = json.loads(STATE.read_text())
    if state["stage"] not in {"ready", "scheduled"}:
        raise RuntimeError("Private plane is not ready")
    if bootstrap:
        assert state["stage"] == ("scheduled" if recovery else "ready")
        if recovery:
            original = state["bootstrap"]
            instance_id = f"{original['cron']}-{original['scheduledTime']}"
            failure = cf("workflows", "instances", "get", instance_id, "--workflow-name", NAME)
            assert failure["status"] == "errored" and failure["step_count"] == 0
            assert failure["trigger"]["source"] == "cron"
            state["firstNativeFailure"] = {"instanceId": instance_id, "metadata": failure}
        epoch = math.ceil((time.time() + (5 if recovery else 16)*60) / 300) * 300
        moment = datetime.fromtimestamp(epoch, timezone.utc)
        state["bootstrap"] = {"scheduledTime": epoch * 1000, "utc": moment.isoformat(),
                              "cron": f"{moment.minute} {moment.hour} {moment.day} {moment.month} *"}
        save(STATE, state)
    plan = prepare_config(state["serviceId"], state.get("bootstrap") if bootstrap else None, enabled=True)
    if not bootstrap:
        state.setdefault("bootstrapProviderReadback", state["readback"])
    save(CONFIG, plan)
    deploy()
    state["readback"] = verify_worker()
    state["schedules"] = plan["workflows"][0]["schedules"]
    state["stage"] = "scheduled" if bootstrap else "weekly"
    state["scheduleReadbackAt"] = now()
    save(STATE, state)
    print(json.dumps({"stage": state["stage"], "bootstrap": state.get("bootstrap"),
                      "schedules": state["schedules"], "workflow": state["readback"]["workflow"]}))


if __name__ == "__main__":
    command = sys.argv[1]
    if command == "install":
        install()
    elif command == "resume":
        resume()
    elif command == "recover":
        activate(True, recovery=True)
    elif command in {"activate", "weekly"}:
        activate(command == "activate")
    else:
        raise SystemExit("Expected install, activate or weekly")
