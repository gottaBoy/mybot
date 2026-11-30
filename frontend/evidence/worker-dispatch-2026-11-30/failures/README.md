# Superseded C02 browser attempts

These records preserve three pre-final-build failures. They used the same
owned ports and cleanup path, but the production bundle predated the final
worker-dispatch wire/admission fixes, so they are not counted as C02 browser
evidence. The final run is recorded in [final/verification.json](../final/verification.json).

`occupied-port/verification.json` is a deliberate startup rejection check after
the final browser run. Root held port4197, verified zero API requests, retained
that listener and confirmed the runner did not claim the occupied port was
closed. Its `status=failed` is the expected result of that fixture guard check.
