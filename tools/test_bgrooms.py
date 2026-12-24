"""Room joins in bgrooms.py, run against a stand-in for the engine and page."""

import sys
import types
import unittest
from pathlib import Path
from unittest import mock

PYTHON_DIR = (
    Path(__file__).resolve().parent.parent
    / 'engine/src/assets/ba_data/python'
)


class FakeTimer:
    """An engine timer that keeps firing until its owner drops it."""

    live: list['FakeTimer'] = []

    def __init__(self, _seconds, call, repeat=False):
        self.call = call
        FakeTimer.live.append(self)


class FakePage:
    """The parts of the web page a join talks to."""

    def __init__(self):
        self.result = ''
        self.calls = []

    def run(self, code):
        if '_bgJoinResult = ""' in code:
            self.result = ''
        else:
            self.calls.append(code)

    def eval(self, code):
        return self.result if '_bgJoinResult' in code else '1'

    def count(self, text):
        return sum(text in call for call in self.calls)


page = FakePage()
bs = mock.MagicMock()
bui = mock.MagicMock()
bui.AppTimer = FakeTimer
bui.MainWindow = object
sys.modules['bascenev1'] = bs
sys.modules['bauiv1'] = bui
sys.modules['_baplus'] = types.SimpleNamespace(
    web_js_run=lambda code: page.run(code),
    web_js_eval=lambda code: page.eval(code),
)
package = types.ModuleType('bauiv1lib')
package.__path__ = [str(PYTHON_DIR / 'bauiv1lib')]
sys.modules['bauiv1lib'] = package

from bauiv1lib import bgrooms  # noqa: E402


def run_seconds(seconds):
    """Fire join timers that something still holds, four times a second."""
    for _ in range(int(seconds * 4)):
        for timer in list(FakeTimer.live):
            owner = getattr(timer.call, '__self__', None)
            if isinstance(owner, bgrooms._JoinPoller) and owner._timer is timer:
                timer.call()


class JoinTest(unittest.TestCase):
    def setUp(self):
        global page
        page = FakePage()
        FakeTimer.live.clear()
        bgrooms._JoinPoller._active = None
        bs.reset_mock()
        for name, value in (('fix', None), ('playlist', [])):
            patch = mock.patch.object(
                bgrooms.RoomSettings, name, return_value=value
            )
            patch.start()
            self.addCleanup(patch.stop)

    def test_clicking_join_again_does_not_leave_the_room_later(self):
        for _ in range(3):
            bgrooms.join_room('ABC234')
        page.result = 'ok'
        run_seconds(120)
        self.assertEqual(bs.connect_to_party.call_count, 1)
        self.assertEqual(page.count('bgLeaveRoom'), 0)
        self.assertEqual(page.count('join_timeout'), 0)

    def test_creating_a_room_while_joining_keeps_it_open(self):
        bgrooms.join_global()
        bgrooms.start_room(bgrooms.RoomSettings())
        run_seconds(120)
        self.assertEqual(page.count('bgCreateRoom'), 1)
        self.assertEqual(page.count('bgLeaveRoom'), 0)

    def test_join_global_twice_opens_one_room(self):
        with mock.patch.object(bgrooms, 'start_room') as start:
            bgrooms.join_global()
            bgrooms.join_global()
            page.result = 'create'
            run_seconds(120)
        self.assertEqual(start.call_count, 1)
        self.assertEqual(page.count('bgLeaveRoom'), 0)

    def test_a_page_that_never_answers_still_times_out_once(self):
        failed = []
        bgrooms.join_room('ABC234', failed.append)
        run_seconds(120)
        self.assertEqual(failed, ['timeout'])
        self.assertEqual(page.count('join_timeout'), 1)


if __name__ == '__main__':
    unittest.main()
