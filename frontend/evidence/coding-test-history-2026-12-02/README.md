# Actual Coding Test History

Final production evidence: [round09](round-09/README.md).

This is read-only UI verification over existing RunDetail records. Two real
confined coding Runs are set up through the existing API in an owned temporary
fixture, with three deterministic local text responses. Evidence clicks/history
reads themselves never start a model/test or write a resource.

Retained rounds:

- Round01 passed six flows but its desktop table needed horizontal scrolling.
- Round02 found an extra outer focus stop that did not scroll the actual table.
- Round03 needed to wait for the table resize observer's focusable scroll group.
- Round04/05 reached mobile keyboard tests but native ArrowRight did not reliably
  scroll under the automated input/viewport setup.
- Round06 stopped when Orca's focus protection explicitly refused an unsent click.
- Round07 reproduced the mobile ArrowRight limitation in an Orca headless page.
- Round08 passed six flows with actual Tab focus/scroll checks, but final header
  widths were improved afterward.
- Round09 uses the final source/build/verifier and passes the complete flow again.

No round is combined with another as final evidence. Mobile Tab reaches the
exact offscreen evidence button and automatically reveals it; mobile native
ArrowRight is not claimed certified. Screenshots are fixture-only. Main-project
private data, credentials, paid providers and physical devices are not evidence
from these runs.
