# ADR-0043 Production Browser Verification

Executed 2026-12-01T02:28:18.544Z. Result: failed; acceptanceComplete=false.

9 checks, 0 geometry samples, 3 viewport screenshots. Exact sources, build/verifier hashes before and after, actual fixture calls/Runs/reports, original source ledger, HTTP/errors and owned process/port exits are recorded in verification.json.

Model text is deterministic owned fixture text. No paid-model quality, physical-phone, primary 4180/5173 or production database evidence is claimed.

This failed or superseded round is retained separately: Error: locator.click: Error: strict mode violation: getByRole('button', { name: /^Keep editing$/ }) resolved to 2 elements:
    1) <button type="button" data-size="md" data-variant="ghost" data-elevation="none" data-astryx-pressable="" data-astryx-edge-comp="" aria-label="Keep editing" class="astryx-button x1k57tk5 x1vidyx5 x1t137rt x1jhp3zv xx47ajj x16bblx1 x1wfwxd8 x13aywxo x1n2onr6 x3nfvp2 x6s0dn4 xl56j7k x1txdalj xc342km xng3xce x1jxw6zd xjb2p0i xcr08ib x1kq96og x1e4wzip xuxw1ft xeuugli x1ypdohk x16khyan xrafxwg xuedmi6 x12w9bfk xlr8y92 x1ueg155 x1v15ycx xioom0i xnjsko4 xt970qd x2lah0s x1x1rfll x11z29ks xli5ek3 xem8lmn xogcwk…>…</button> aka getByLabel('Keep editing')
    2) <button type="button" data-size="md" data-elevation="none" data-variant="secondary" data-astryx-pressable="" class="astryx-button x1k57tk5 x1vidyx5 x1t137rt x1jhp3zv xx47ajj x16bblx1 x1wfwxd8 x13aywxo x1n2onr6 x3nfvp2 x6s0dn4 xl56j7k x1txdalj xce4md1 xrrkdod xc342km xng3xce x1jxw6zd xjb2p0i xcr08ib x1kq96og x1e4wzip xuxw1ft xeuugli x193iq5w x1ypdohk x16khyan xrafxwg xuedmi6 x12w9bfk xlr8y92 x11l75t8 x11z29ks xli5ek3 xem8lmn xogcwkh x1t1ddl7 xziyay6 xz2mauf x1l7afqf x14e4jsf x6su2wr xif6eam x1ocadqd x1…>…</button> aka locator('button').filter({ hasText: 'Keep editing' })

Call log:
[2m  - waiting for getByRole('button', { name: /^Keep editing$/ })[22m
.
