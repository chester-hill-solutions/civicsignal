# Pinned publisher intermediate: Entrust OV TLS Issuing RSA CA 2

`EntrustOVTLSIssuingRSACA2.crt` is the intermediate that issues the ResearchNet
(CIHR funding opportunities) leaf `CN=researchnet-recherchenet.ca`.

- Subject: `C=CA, O=Entrust Limited, CN=Entrust OV TLS Issuing RSA CA 2`
- Issuer: `C=GB, O=Sectigo Limited, CN=Sectigo Public Server Authentication Root R46`
- Validity: 2024-12-11 to 2027-12-10
- SHA-256: `f4c06e249e484bb5916da3914674bee41ce139595954f68700bead86fba51822`

## Why it is pinned

The publisher serves the leaf **without its issuer**, so clients report
`unable to verify the first certificate`. This is the publisher's chain
misconfiguration and should be reported upstream (ResearchNet / CIHR). The
leaf's Authority Information Access names
`http://crt.sectigo.com/EntrustOVTLSIssuingRSACA2.crt`; CivicSignal never
fetches that URL at runtime. The verified copy is pinned in this directory.

The acquisition verifies the pinned certificate against the live leaf
(the leaf signature, with the issuer name implied by the chain) before adding it as an extra
trust anchor beside the system roots (`curl --cacert`). Full verification stays
on: no `--insecure`, no http source, no fallback.

## Provenance

Pinned 2026-12-06 from the intermediate the publisher itself presented in its
TLS chain, after `openssl verify -partial_chain -trusted` accepted the live leaf
against it. The AIA URL was not reachable from the build machine that day
(TLS handshake alert 40 from `crt.sectigo.com`), so the pin was taken from the
publisher's own chain rather than from the AIA download; the runtime still
verifies the pin against the live leaf on every acquisition and fails closed if
the publisher rotates its issuer. Replace this file (and the sha256 constant in
`scripts/cihr-funding-opportunities.py`) when the issuer changes.
