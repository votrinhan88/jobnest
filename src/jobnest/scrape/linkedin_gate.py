"""One shared pace for every LinkedIn request in this process.

JobSpy ends a LinkedIn search at the first HTTP 429. This gate spaces the
requests out, steps the gap up on 429 and steps it down after clean runs, and
retries a 429 once. Other boards are not touched.
"""
import logging
import threading
import time

LOG_NAME = "jobnest.linkedin_gate"
log = logging.getLogger(LOG_NAME)

_GATE_ATTR = "_linkedin_gate"


class AdaptiveGate:
    def __init__(
        self,
        ladder=(2, 4, 8, 16),
        clean_to_step_down=10,
        clock=time.monotonic,
        sleep=time.sleep,
    ):
        self._ladder = tuple(ladder)
        self._clean_to_step_down = clean_to_step_down
        self._clock = clock
        self._sleep = sleep
        self._lock = threading.Lock()
        self._rung = 0
        self._clean = 0
        self._last_slot = None
        self._last_429 = None

    @property
    def gap(self):
        with self._lock:
            return self._ladder[self._rung]

    def wait(self):
        with self._lock:
            now = self._clock()
            gap = self._ladder[self._rung]
            if self._last_slot is None:
                slot = now
            else:
                slot = max(now, self._last_slot + gap)
            self._last_slot = slot
        delay = slot - now
        if delay > 0:
            self._sleep(delay)
        return slot

    def on_429(self):
        with self._lock:
            now = self._clock()
            self._clean = 0
            # Requests that were in flight together share one 429 event.
            if self._last_429 is not None and now - self._last_429 < self._ladder[self._rung]:
                return
            self._last_429 = now
            top = len(self._ladder) - 1
            if self._rung == top:
                return
            self._rung += 1
            log.info("LinkedIn gap is now %g s after 429", self._ladder[self._rung])

    def on_ok(self):
        with self._lock:
            self._clean += 1
            if self._clean < self._clean_to_step_down:
                return
            self._clean = 0
            if self._rung == 0:
                return
            self._rung -= 1
            log.info(
                "LinkedIn gap is now %g s after clean requests",
                self._ladder[self._rung],
            )


def install(gate=None):
    import jobspy.linkedin as linkedin

    base = linkedin.RequestsRotating
    if getattr(base, _GATE_ATTR, None) is not None:
        return getattr(base, _GATE_ATTR)
    if gate is None:
        gate = AdaptiveGate()

    class GatedRequestsRotating(base):
        def request(self, *args, **kwargs):
            gate.wait()
            response = super().request(*args, **kwargs)
            if response.status_code not in {429, 999}:
                gate.on_ok()
                return response
            gate.on_429()
            log.info("LinkedIn returned %s. Retrying once.", response.status_code)
            gate.wait()
            response = super().request(*args, **kwargs)
            if response.status_code not in {429, 999}:
                gate.on_ok()
            return response

    setattr(GatedRequestsRotating, _GATE_ATTR, gate)
    linkedin.RequestsRotating = GatedRequestsRotating
    return gate
