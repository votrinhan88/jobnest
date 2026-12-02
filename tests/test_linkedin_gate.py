"""Tests for the shared LinkedIn gate. Fake clock and fake sleep, no network."""
import logging
import threading

import jobspy.linkedin as linkedin
import pytest

from jobnest.scrape.linkedin_gate import AdaptiveGate, install


class FakeResponse:
    def __init__(self, status_code):
        self.status_code = status_code


def make_gate(now=0.0, **kwargs):
    clock = {"t": now}
    sleeps = []
    gate = AdaptiveGate(
        clock=lambda: clock["t"], sleep=sleeps.append, **kwargs
    )
    return gate, clock, sleeps


@pytest.fixture
def restore_requests_class():
    original = linkedin.RequestsRotating
    yield
    linkedin.RequestsRotating = original


def scripted_base(script):
    class ScriptedBase:
        def __init__(self, proxies=None, clear_cookies=False):
            self.clear_cookies = clear_cookies

        def request(self, method, url, **kwargs):
            outcome = script.pop(0)
            if isinstance(outcome, BaseException):
                raise outcome
            return FakeResponse(outcome)

    return ScriptedBase


class TestSpacing:
    def test_concurrent_threads_reserve_slots_at_least_gap_apart(self):
        gate, _, _ = make_gate(now=100.0)
        slots = []
        slots_lock = threading.Lock()

        def worker():
            for _ in range(5):
                slot = gate.wait()
                with slots_lock:
                    slots.append(slot)

        threads = [threading.Thread(target=worker) for _ in range(4)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        slots.sort()
        assert len(slots) == 20
        gaps = [later - earlier for earlier, later in zip(slots, slots[1:])]
        assert min(gaps) >= gate.gap

    def test_wait_sleeps_until_the_reserved_slot(self):
        gate, _, sleeps = make_gate(now=10.0)
        gate.wait()
        gate.wait()
        assert sleeps == [2.0]


class TestStepUp:
    def test_one_429_steps_up_one_rung(self):
        gate, _, _ = make_gate()
        gate.on_429()
        assert gate.gap == 4

    def test_burst_of_429s_in_one_window_counts_as_one_step(self):
        gate, _, _ = make_gate()
        for _ in range(4):
            gate.on_429()
        assert gate.gap == 4

    def test_429_after_the_window_steps_up_again(self):
        gate, clock, _ = make_gate()
        gate.on_429()
        clock["t"] = 10.0
        gate.on_429()
        assert gate.gap == 8

    def test_top_rung_holds(self):
        gate, clock, _ = make_gate()
        for step in range(10):
            clock["t"] = step * 100.0
            gate.on_429()
        assert gate.gap == 16


class TestStepDown:
    def test_ten_clean_requests_step_down_one_rung(self):
        gate, _, _ = make_gate()
        gate.on_429()
        for _ in range(10):
            gate.on_ok()
        assert gate.gap == 2

    def test_fewer_clean_requests_do_not_step_down(self):
        gate, _, _ = make_gate()
        gate.on_429()
        for _ in range(9):
            gate.on_ok()
        assert gate.gap == 4

    def test_a_429_resets_the_clean_counter(self):
        gate, clock, _ = make_gate()
        gate.on_429()
        for _ in range(9):
            gate.on_ok()
        clock["t"] = 10.0
        gate.on_429()
        for _ in range(9):
            gate.on_ok()
        assert gate.gap == 8

    def test_first_rung_holds(self):
        gate, _, _ = make_gate()
        for _ in range(25):
            gate.on_ok()
        assert gate.gap == 2


class TestInstall:
    def test_429_then_200_returns_the_200_after_one_retry(
        self, restore_requests_class, caplog
    ):
        base = scripted_base([429, 200])
        linkedin.RequestsRotating = base
        gate, _, sleeps = make_gate()
        install(gate=gate)

        session = linkedin.RequestsRotating()
        with caplog.at_level(logging.INFO, logger="jobnest.linkedin_gate"):
            response = session.request("GET", "https://example.test/")

        assert response.status_code == 200
        assert gate.gap == 4
        assert "retry" in caplog.text.lower()

    def test_429_then_429_returns_the_second_429(self, restore_requests_class):
        base = scripted_base([429, 429])
        linkedin.RequestsRotating = base
        gate, _, _ = make_gate()
        install(gate=gate)

        response = linkedin.RequestsRotating().request("GET", "https://example.test/")

        assert response.status_code == 429

    def test_200_returns_at_once_without_sleeping(self, restore_requests_class):
        base = scripted_base([200])
        linkedin.RequestsRotating = base
        gate, _, sleeps = make_gate()
        install(gate=gate)

        response = linkedin.RequestsRotating().request("GET", "https://example.test/")

        assert response.status_code == 200
        assert sleeps == []

    def test_patching_twice_is_safe(self, restore_requests_class):
        base = scripted_base([200])
        linkedin.RequestsRotating = base
        gate, _, _ = make_gate()
        install(gate=gate)
        install(gate=gate)

        assert linkedin.RequestsRotating.__bases__ == (base,)

    def test_exceptions_pass_through(self, restore_requests_class):
        base = scripted_base([ConnectionError("reset")])
        linkedin.RequestsRotating = base
        gate, _, _ = make_gate()
        install(gate=gate)

        with pytest.raises(ConnectionError, match="reset"):
            linkedin.RequestsRotating().request("GET", "https://example.test/")
