# ResearchNet TLS certificate chain incident draft

**Recipient** — `support-soutien@cihr-irsc.gc.ca`, the [CIHR Contact Centre for ResearchNet technical support](https://cihr-irsc.gc.ca/e/9833.html)

**Subject** — ResearchNet funding listings may be missing a TLS intermediate certificate

Hello CIHR Contact Centre,

CivicSignal reads the public English and French funding opportunity listings on `www.researchnet-recherchenet.ca`. Our Linux collector received curl error 60, `unable to get local issuer certificate`, while opening the English listing on December 2 around 9:31 a.m. ET and the French listing on December 3 around 9:30 a.m. ET.

At 11:15 a.m. ET on December 3, a separate workstation connection to the same TLS hostname on port 443 reported one certificate. The leaf was issued to Shared Services Canada by `Entrust OV TLS Issuing RSA CA 2` and had SHA-256 fingerprint `66:FB:19:0E:B2:7C:0E:3E:CB:2A:1D:FC:53:40:B3:B9:22:60:8B:98:DA:F8:EF:0B:E5:60:62:8A:1D:CE:45:1B`. Offline hostname and server-purpose verification succeeded against a trusted Sectigo R46 root when the matching Entrust intermediate was provided as an untrusted chain-building certificate.

Could you route this to the ResearchNet TLS operations team and ask them to check that every frontend for this hostname presents the matching intermediate with the leaf? A test from a fresh client without a cached intermediate would help confirm the repair. We can recheck both public listings once the chain is updated.

Thank you,

CivicSignal engineering

## Internal verification

The leaf observation is from the workstation path. The hosted collector's presented chain and exact bundled roots remain unverified. The December 1 last-good archive remains in place. No message has been sent. [Scheduled receipts and replay](scheduled-reg-05-reg-16-cihr.json)
