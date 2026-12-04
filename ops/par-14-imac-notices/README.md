# Private PAR-14 notice collection

Cloudflare starts one Workflow on the native Sunday 21:00 UTC schedule. An authenticated Workers VPC Service binds to the iMac’s loopback collector port through its dedicated connector. The iMac’s user service collects and replays session 45-1 ACVA and AGRI English and French notices. It uses the retained committee parser, one request at a time, and stops at a failed publisher response. The acquisition caps are 350 sources, 8 MiB per response, 1 GiB total, and ten minutes. Linked originals and serving are outside this deployment.

The Worker stores verified source bodies, manifests, and an immutable dated receipt under `weekly/committee-replay-notices/imac-recurring` in private R2. A failed occurrence records a degraded receipt and leaves earlier successful receipts and archives available. The iMac retains an occurrence marker so an interrupted or repeated invocation cannot start acquisition again for the same time. It releases the local archive after the Worker’s R2 commit.

## Readback

From this directory, run `python3 -B verify-occurrence.py <scheduled-epoch-ms>` with the existing authenticated Cloudflare CLI access. The verifier matches the provider instance and exact dated receipt, restores the R2 archive to scratch, checks every object hash, and replays the manifest without fetching publisher data. Without an argument it verifies the first scheduled occurrence.

On the iMac, `systemctl --user status civicsignal-par14-collector.service civicsignal-par14-connector.service` shows both dedicated services. The scoped tunnel token and relay credential live in the iMac service directory. The Worker only holds the relay credential as a secret binding.

To stop new runs, remove `workflows[0].schedules` from the private Wrangler configuration and deploy it with `wrangler deploy --config wrangler.json`. Then verify the Workflow schedule readback before stopping the dedicated iMac services. Keep the R2 occurrences and manifests for replay.
