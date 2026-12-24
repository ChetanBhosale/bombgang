# Released under the MIT License. See LICENSE for details.
#
"""BombGang online play: Join Global, Create Room and Join Room."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, override

import bascenev1 as bs
import bauiv1 as bui

if TYPE_CHECKING:
    from typing import Any, Callable

ROOM_PLAYLIST_NAME = 'BombGang Room'
HOST_PORT = 43210

# Game types offered in Create Room, in menu order.
GAME_TYPES: list[str] = [
    'bascenev1lib.game.deathmatch.DeathMatchGame',
    'bascenev1lib.game.elimination.EliminationGame',
    'bascenev1lib.game.kingofthehill.KingOfTheHillGame',
    'bascenev1lib.game.capturetheflag.CaptureTheFlagGame',
    'bascenev1lib.game.hockey.HockeyGame',
    'bascenev1lib.game.football.FootballTeamGame',
    'bascenev1lib.game.race.RaceGame',
    'bascenev1lib.game.meteorshower.MeteorShowerGame',
    'bascenev1lib.game.keepaway.KeepAwayGame',
    'bascenev1lib.game.chosenone.ChosenOneGame',
    'bascenev1lib.game.conquest.ConquestGame',
    'bascenev1lib.game.assault.AssaultGame',
    'bascenev1lib.game.easteregghunt.EasterEggHuntGame',
]

ALL_MAPS = '__all__'

# Settings of the room this browser hosts, if any.
CURRENT_ROOM: RoomSettings | None = None


def _js(code: str) -> None:
    import _baplus

    _baplus.web_js_run(code)


def _js_val(code: str) -> str:
    import _baplus

    return _baplus.web_js_eval(code)


def _game_class(type_name: str) -> type[bs.GameActivity] | None:
    try:
        cls = bui.getclass(type_name, bs.GameActivity)
    except Exception:
        return None
    return cls


@dataclass
class RoomSettings:
    """What the host picked in Create Room."""

    game_type: str = GAME_TYPES[0]
    teams: bool = False
    map_name: str = ALL_MAPS
    max_players: int = 12
    public: bool = False
    bots: bool = False
    extra: dict[str, Any] = field(default_factory=dict)

    @property
    def sessiontype(self) -> type[bs.Session]:
        return bs.DualTeamSession if self.teams else bs.FreeForAllSession

    def available_game_types(self) -> list[str]:
        """Game types that work with the chosen Free-for-All or Teams."""
        from bascenev1lib.bgbots import BOT_GAMES

        out = []
        for name in GAME_TYPES:
            if self.bots and name not in BOT_GAMES:
                continue
            cls = _game_class(name)
            if cls is not None and cls.supports_session_type(
                self.sessiontype
            ):
                out.append(name)
        return out

    def available_maps(self) -> list[str]:
        """Maps the chosen game type supports in the chosen mode."""
        cls = _game_class(self.game_type)
        if cls is None:
            return []
        return list(cls.get_supported_maps(self.sessiontype))

    def fix(self) -> None:
        """Keep choices valid after another choice changed."""
        self.max_players = min(12, max(2, int(self.max_players)))
        games = self.available_game_types()
        if self.game_type not in games and games:
            self.game_type = games[0]
        if (
            self.map_name != ALL_MAPS
            and self.map_name not in self.available_maps()
        ):
            self.map_name = ALL_MAPS

    def playlist(self) -> list[dict[str, Any]]:
        """One playlist entry per map; every map rotates if ALL_MAPS."""
        maps = (
            self.available_maps()
            if self.map_name == ALL_MAPS
            else [self.map_name]
        )
        settings = dict(self.extra)
        return [
            {'type': self.game_type, 'settings': {**settings, 'map': m}}
            for m in maps
        ]


def game_display_name(type_name: str) -> bui.Lstr:
    """Localized name of a game type."""
    cls = _game_class(type_name)
    if cls is None:
        return bui.Lstr(value=type_name.rsplit('.', 1)[-1])
    return cls.get_display_string()


class _NameWait:
    """Runs a room action once the page has a player name."""

    _active: _NameWait | None = None

    def __init__(self, then: Callable[[], None]) -> None:
        _NameWait._active = self
        self._then = then
        self._timer = bui.AppTimer(0.25, self._poll, repeat=True)

    def _poll(self) -> None:
        if _js_val('window.bgHasName() ? "1" : ""'):
            self._timer = None
            _NameWait._active = None
            self._then()


def _with_name(then: Callable[[], None]) -> None:
    """Ask for a player name on the page first if none is saved yet."""
    if _js_val('window.bgHasName() ? "1" : ""'):
        then()
        return
    _js('window.bgAskName();')
    _NameWait(then)


class _AutoJoinPlayer:
    """Asks for a lobby player until the room gives this device one."""

    RETRY_SECONDS = 2.0
    MAX_REQUESTS = 15

    _active: _AutoJoinPlayer | None = None

    def __init__(
        self, client: bool, device: bs.InputDevice | None = None
    ) -> None:
        if _AutoJoinPlayer._active is not None:
            _AutoJoinPlayer._active._timer = None
        _AutoJoinPlayer._active = self
        self._client = client
        self._device = device
        self._requests = 0
        self._next_request = 0.0
        self._timer = bui.AppTimer(0.25, self._poll, repeat=True)

    def _stop(self) -> None:
        self._timer = None
        if _AutoJoinPlayer._active is self:
            _AutoJoinPlayer._active = None

    def _poll(self) -> None:
        if self._client:
            # Until the host answers, this browser is still in its own menu
            # session, which turns every player away.
            if (
                bs.get_connection_to_host_info_2() is None
                or bs.get_foreground_host_session() is not None
            ):
                return
        elif bs.get_foreground_host_session() is None:
            return

        device = self._device
        if device is None or not device.exists() or device.is_remote_client:
            device = bs.get_main_ui_input_device()
        if device is None or device.is_remote_client:
            device = bs.getinputdevice('TouchScreen', '#1', doraise=False)
        if device is None:
            device = bs.getinputdevice('Keyboard', '#1', doraise=False)
        if device is None:
            return

        if device.is_attached_to_player():
            self._stop()
            return
        now = bui.apptime()
        if now < self._next_request:
            return
        if self._requests >= self.MAX_REQUESTS:
            self._stop()
            return
        self._requests += 1
        self._next_request = now + self.RETRY_SECONDS
        device.request_player()


def start_room(settings: RoomSettings) -> None:
    """Start the host session for a room and open it to joiners."""
    _with_name(lambda: _start_room(settings))


def _start_room(settings: RoomSettings, take_over_code: str = '') -> None:
    _JoinPoller.stop_active()
    device = bs.get_main_ui_input_device()
    settings.fix()
    if settings.public:
        settings.bots = False
    cfg = bui.app.config
    if settings.teams:
        playlists_key = 'Team Tournament Playlists'
        selection_key = 'Team Tournament Playlist Selection'
        randomize_key = 'Team Tournament Playlist Randomize'
    else:
        playlists_key = 'Free-for-All Playlists'
        selection_key = 'Free-for-All Playlist Selection'
        randomize_key = 'Free-for-All Playlist Randomize'
    playlists = cfg.setdefault(playlists_key, {})
    playlists[ROOM_PLAYLIST_NAME] = settings.playlist()
    cfg[selection_key] = ROOM_PLAYLIST_NAME
    cfg[randomize_key] = settings.map_name == ALL_MAPS
    cfg['Team Game Max Players'] = settings.max_players
    cfg['Free-for-All Max Players'] = settings.max_players
    # Rooms go straight to the match; How to Play covers the tutorial.
    cfg['Show Tutorial'] = False
    cfg.commit()

    bs.set_public_party_max_size(settings.max_players)
    global CURRENT_ROOM  # pylint: disable=global-statement
    CURRENT_ROOM = settings

    info = {
        'game': settings.game_type.rsplit('.', 1)[-1],
        'teams': settings.teams,
        'max': settings.max_players,
        'public': settings.public,
        'settings': {
            'game_type': settings.game_type,
            'map_name': settings.map_name,
            'teams': settings.teams,
            'public': settings.public,
            'bots': settings.bots,
            'max_players': settings.max_players,
        },
    }
    _js(
        f'window.bgCreateRoom({json.dumps(info)},'
        f' {json.dumps(take_over_code)});'
    )
    bs.new_host_session(settings.sessiontype)
    _AutoJoinPlayer(client=False, device=device)


def clean_code(code: str) -> str:
    """A room code in any case, with spaces or dashes dropped."""
    return ''.join(ch for ch in code if ch.isascii() and ch.isalnum()).upper()


def join_room(code: str, on_fail: Callable[[str], None] | None = None) -> None:
    """Connect to a room by its code, then join the host's party."""
    code = clean_code(code)
    if not code:
        bui.screenmessage('Enter a room code.', color=(1, 0.3, 0.3))
        return
    _with_name(lambda: _join_room(code, on_fail))


def _join_room(
    code: str, on_fail: Callable[[str], None] | None, retries: int = 0
) -> None:
    bui.screenmessage(f'Joining room {code}...', color=(1, 1, 0.3))
    _js(f'window.bgJoinRoom({json.dumps(code)}, {retries});')
    _JoinPoller(on_fail)


def join_global() -> None:
    """Join any public room with space, or create a public room."""
    _with_name(_join_global)


def _join_global() -> None:
    bui.screenmessage('Finding a match...', color=(1, 1, 0.3))
    _js('window.bgJoinGlobal();')
    _JoinPoller(None, global_mode=True)


class _JoinPoller:
    """Waits for the page to report join results."""

    _active: _JoinPoller | None = None

    def __init__(
        self, on_fail: Callable[[str], None] | None, global_mode: bool = False
    ) -> None:
        # An older join that is still waiting would time out later and leave
        # the room this one gets into.
        self.stop_active()
        _JoinPoller._active = self
        self._on_fail = on_fail
        self._global = global_mode
        self._device = bs.get_main_ui_input_device()
        self._tries = 0
        _js('window._bgJoinResult = "";')
        self._timer: bui.AppTimer | None = bui.AppTimer(
            0.25, self._poll, repeat=True
        )

    @classmethod
    def stop_active(cls) -> None:
        """Stop waiting for the current join, if there is one."""
        if cls._active is not None:
            cls._active._timer = None
            cls._active = None

    def _poll(self) -> None:
        self._tries += 1
        result = _js_val('window._bgJoinResult || ""')
        if not result:
            # The page gives up first and says why; this only covers a page
            # that never answers.
            if self._tries > 260:
                _js('window.bgLeaveRoom(); window.bgReport("join_timeout");')
                self._finish('timeout')
            return
        self._finish(result)

    def _finish(self, result: str) -> None:
        self._timer = None
        _JoinPoller._active = None
        _js('window._bgJoinResult = "";')
        if result == 'ok':
            bui.screenmessage('Connected!', color=(0.3, 1, 0.3))
            bs.connect_to_party('127.0.0.1', port=HOST_PORT)
            _AutoJoinPlayer(client=True, device=self._device)
            return
        if result == 'create' and self._global:
            settings = RoomSettings(public=True, bots=False)
            settings.fix()
            start_room(settings)
            return
        messages = {
            'not-found': 'Room not found. Check the code.',
            'full': 'Room full.',
            'timeout': 'Could not connect. Try again.',
            'network': 'Could not connect. Check your internet.',
        }
        msg = messages.get(result, 'Could not join the room.')
        bui.screenmessage(msg, color=(1, 0.3, 0.3))
        bui.getsound('error').play()
        if self._on_fail is not None:
            self._on_fail(result)


_SETTING_FIELDS = (
    'game_type',
    'map_name',
    'teams',
    'public',
    'bots',
    'max_players',
)
_pending_handover: Callable[[], None] | None = None


def handover() -> None:
    """Act on the page's report that the room host is gone."""
    global _pending_handover  # pylint: disable=global-statement
    raw = _js_val('JSON.stringify(window._bgHandover || null)')
    _js('window._bgHandover = null;')
    data = json.loads(raw) if raw else None
    if not isinstance(data, dict):
        return
    code = str(data.get('code', ''))
    left = str(data.get('previousHost') or 'The host')
    action = data.get('action')
    then: Callable[[], None] | None
    if action == 'host':
        raw_settings = data.get('settings') or {}
        settings = RoomSettings(
            **{k: raw_settings[k] for k in _SETTING_FIELDS if k in raw_settings}
        )
        settings.fix()
        message = f'{left} left. You are now the host.'
        then = lambda: _start_room(settings, take_over_code=code)
    elif action == 'join':
        new_host = str(data.get('hostName') or 'Another player')
        message = f'{left} left. {new_host} is now the host.'
        then = lambda: _join_room(code, None, retries=15)
    elif action == 'rejoin':
        message = 'Lost the host. Reconnecting...'
        then = lambda: _join_room(code, None, retries=5)
    else:
        message = f'{left} left and the room closed.'
        then = None

    def run() -> None:
        bui.screenmessage(message, color=(1, 0.8, 0.2))
        bui.getsound('swish').play()
        if then is None:
            _js('window.bgHandoverDone(); window.bgLeaveRoom();')
        else:
            then()

    if bs.get_connection_to_host_info_2() is not None:
        # The main menu runs it once we are out of the old match.
        _pending_handover = run
        _js("Module.ccall('web_drop_host_connection', null, [], []);")
    else:
        run()


def run_pending_handover() -> bool:
    """Run a handover waiting for the main menu; True if there was one."""
    global _pending_handover  # pylint: disable=global-statement
    run, _pending_handover = _pending_handover, None
    if run is None:
        return False
    bui.apptimer(0.5, run)
    return True


def take_url_room_code() -> str:
    """Return the ?room= code from the page URL once, then forget it."""
    code = _js_val('window._bgRoomFromUrl || ""')
    if code:
        _js('window._bgRoomFromUrl = "";')
    return code


def leave_room() -> None:
    """Close any room this browser hosts or joined."""
    try:
        _js('window.bgLeaveRoom && window.bgLeaveRoom({fromMenu: true});')
    except Exception:
        pass


def _base_window(
    width: float, height: float, transition: str | None, origin: Any
) -> dict[str, Any]:
    uiscale = bui.app.ui_v1.uiscale
    scale = (
        1.5
        if uiscale is bui.UIScale.SMALL
        else 1.1 if uiscale is bui.UIScale.MEDIUM else 0.9
    )
    return {
        'root_widget': bui.containerwidget(
            size=(width, height),
            toolbar_visibility='menu_minimal',
            scale=scale,
        ),
        'transition': transition,
        'origin_widget': origin,
    }


class _BGWindow(bui.MainWindow):
    """Shared back button and title for the room windows."""

    def _add_header(self, width: float, height: float, title: str) -> None:
        back = bui.buttonwidget(
            parent=self._root_widget,
            position=(40, height - 85),
            size=(60, 60),
            scale=1.0,
            autoselect=True,
            label=bui.charstr(bui.SpecialChar.BACK),
            button_type='backSmall',
            on_activate_call=self.main_window_back,
        )
        bui.containerwidget(edit=self._root_widget, cancel_button=back)
        bui.textwidget(
            parent=self._root_widget,
            position=(width * 0.5, height - 55),
            size=(0, 0),
            text=title,
            scale=1.3,
            color=bui.app.ui_v1.title_color,
            h_align='center',
            v_align='center',
        )

    @override
    def main_window_should_preserve_selection(self) -> bool:
        return True


class RoomsPlayWindow(_BGWindow):
    """Play screen: Join Global, Create Room, Join Room."""

    def __init__(
        self,
        transition: str | None = 'in_right',
        origin_widget: bui.Widget | None = None,
    ):
        width, height = 1000.0, 520.0
        super().__init__(
            **_base_window(width, height, transition, origin_widget)
        )
        self._add_header(width, height, 'Play')

        bw, bh, gap = 280.0, 260.0, 30.0
        x0 = width * 0.5 - (3 * bw + 2 * gap) * 0.5
        y = height * 0.5 - bh * 0.5 - 30
        items = [
            ('Join Global', 'Play with anyone online', self._global,
             (0.25, 0.65, 0.35)),
            ('Play with Friends', 'Create a private room or join by code',
             self._friends, (0.35, 0.45, 0.85)),
            ('Play with Bots', 'Choose a map and play solo', self._bots,
             (0.75, 0.5, 0.25)),
        ]
        first = None
        for i, (label, sub, call, color) in enumerate(items):
            x = x0 + i * (bw + gap)
            btn = bui.buttonwidget(
                parent=self._root_widget,
                position=(x, y),
                size=(bw, bh),
                autoselect=True,
                button_type='square',
                color=color,
                textcolor=(1, 1, 1),
                label='',
                on_activate_call=call,
            )
            first = first or btn
            bui.textwidget(
                parent=self._root_widget,
                draw_controller=btn,
                position=(x + bw * 0.5, y + bh * 0.58),
                size=(0, 0),
                text=label,
                scale=1.5,
                maxwidth=bw * 0.85,
                color=(1, 1, 1),
                h_align='center',
                v_align='center',
            )
            bui.textwidget(
                parent=self._root_widget,
                draw_controller=btn,
                position=(x + bw * 0.5, y + bh * 0.3),
                size=(0, 0),
                text=sub,
                scale=0.75,
                maxwidth=bw * 0.85,
                color=(0.9, 0.95, 1.0, 0.8),
                h_align='center',
                v_align='center',
            )
        bui.containerwidget(edit=self._root_widget, selected_child=first)

    @override
    def get_main_window_state(self) -> bui.MainWindowState:
        cls = type(self)
        return bui.BasicMainWindowState(
            create_call=lambda transition, origin_widget: cls(
                transition=transition, origin_widget=origin_widget
            )
        )

    def _global(self) -> None:
        if not self.main_window_has_control():
            return
        join_global()

    def _friends(self) -> None:
        if not self.main_window_has_control():
            return
        self.main_window_replace(lambda: FriendsWindow())

    def _bots(self) -> None:
        if not self.main_window_has_control():
            return
        settings = RoomSettings(public=False, bots=True)
        settings.fix()
        maps = settings.available_maps()
        if maps:
            settings.map_name = maps[0]
        self.main_window_replace(lambda: CreateRoomWindow(settings=settings))


class FriendsWindow(_BGWindow):
    """Create a private room or join one by code."""

    def __init__(
        self,
        transition: str | None = 'in_right',
        origin_widget: bui.Widget | None = None,
    ):
        width, height = 800.0, 460.0
        super().__init__(**_base_window(width, height, transition, origin_widget))
        self._add_header(width, height, 'Play with Friends')
        create = bui.buttonwidget(
            parent=self._root_widget,
            position=(80, 120),
            size=(300, 220),
            autoselect=True,
            button_type='square',
            color=(0.35, 0.45, 0.85),
            label='Create Private Room',
            on_activate_call=self._create,
        )
        bui.buttonwidget(
            parent=self._root_widget,
            position=(420, 120),
            size=(300, 220),
            autoselect=True,
            button_type='square',
            color=(0.75, 0.5, 0.25),
            label='Join by Code',
            on_activate_call=self._join,
        )
        bui.containerwidget(edit=self._root_widget, selected_child=create)

    @override
    def get_main_window_state(self) -> bui.MainWindowState:
        cls = type(self)
        return bui.BasicMainWindowState(
            create_call=lambda transition, origin_widget: cls(
                transition=transition, origin_widget=origin_widget
            )
        )

    def _create(self) -> None:
        if self.main_window_has_control():
            self.main_window_replace(lambda: CreateRoomWindow(settings=RoomSettings()))

    def _join(self) -> None:
        if self.main_window_has_control():
            self.main_window_replace(lambda: JoinRoomWindow())


class CreateRoomWindow(_BGWindow):
    """Pick game type, teams, map, and player limit for a private room."""

    _last: RoomSettings | None = None

    def __init__(
        self,
        transition: str | None = 'in_right',
        origin_widget: bui.Widget | None = None,
        settings: RoomSettings | None = None,
    ):
        width, height = 900.0, 640.0
        super().__init__(
            **_base_window(width, height, transition, origin_widget)
        )
        self._width, self._height = width, height
        self._add_header(
            width,
            height,
            'Choose a Map' if settings is not None and settings.bots else 'Create Private Room',
        )
        self._settings = settings or CreateRoomWindow._last or RoomSettings()
        self._bots_mode = settings is not None and settings.bots
        self._settings.fix()
        self._value_buttons: dict[str, bui.Widget] = {}

        rows: list[tuple[str, str]] = [
            ('mode', 'Mode'),
            ('game', 'Game'),
            ('map', 'Map'),
            ('players', 'Max players'),
        ]
        y = height - 150
        for key, label in rows:
            bui.textwidget(
                parent=self._root_widget,
                position=(200, y + 25),
                size=(0, 0),
                text=label,
                scale=1.0,
                color=(0.8, 0.85, 0.9),
                h_align='right',
                v_align='center',
            )
            self._value_buttons[key] = bui.buttonwidget(
                parent=self._root_widget,
                position=(225, y),
                size=(320, 50),
                autoselect=True,
                label='',
                on_activate_call=bui.CallPartial(self._cycle, key),
            )
            y -= 65

        # Map preview: the chosen map, or every map in turn for rotate.
        prev_w, prev_h = 300.0, 146.0
        prev_x, prev_y = 570.0, height - 400
        self._map_image = bui.imagewidget(
            parent=self._root_widget,
            position=(prev_x, prev_y),
            size=(prev_w, prev_h),
            mesh_opaque=bui.getmesh('level_select_button_opaque'),
            mesh_transparent=bui.getmesh('level_select_button_transparent'),
            mask_texture=bui.gettexture('mapPreviewMask'),
        )
        self._map_caption = bui.textwidget(
            parent=self._root_widget,
            position=(prev_x + prev_w * 0.5, prev_y - 22),
            size=(0, 0),
            text='',
            scale=0.9,
            maxwidth=prev_w,
            color=(0.8, 0.85, 0.9),
            h_align='center',
            v_align='center',
        )
        self._preview_maps: list[str] = []
        self._preview_index = 0
        self._preview_map = ''
        self._preview_timer = bui.AppTimer(
            1.5, bui.WeakCallStrict(self._next_preview), repeat=True
        )

        create = bui.buttonwidget(
            parent=self._root_widget,
            position=(width * 0.5 - 150, 35),
            size=(300, 70),
            autoselect=True,
            color=(0.25, 0.65, 0.35),
            textcolor=(1, 1, 1),
            label='Start Bot Match' if self._bots_mode else 'Create Room',
            text_scale=1.3,
            on_activate_call=self._create,
        )
        bui.containerwidget(
            edit=self._root_widget,
            start_button=create,
            selected_child=self._value_buttons['mode'],
        )
        self._refresh()

    @override
    def get_main_window_state(self) -> bui.MainWindowState:
        cls = type(self)
        settings = self._settings if self._bots_mode else None
        return bui.BasicMainWindowState(
            create_call=lambda transition, origin_widget: cls(
                transition=transition,
                origin_widget=origin_widget,
                settings=settings,
            )
        )

    def _cycle(self, key: str) -> None:
        s = self._settings
        if key == 'mode':
            s.teams = not s.teams
        elif key == 'game':
            games = s.available_game_types()
            i = games.index(s.game_type) if s.game_type in games else -1
            s.game_type = games[(i + 1) % len(games)]
            s.map_name = ALL_MAPS
        elif key == 'map':
            maps = [ALL_MAPS] + s.available_maps()
            i = maps.index(s.map_name) if s.map_name in maps else 0
            s.map_name = maps[(i + 1) % len(maps)]
        elif key == 'players':
            s.max_players = 2 if s.max_players >= 12 else s.max_players + 1
        s.fix()
        bui.getsound('click01').play()
        self._refresh()

    def _refresh(self) -> None:
        s = self._settings
        labels: dict[str, str | bui.Lstr] = {
            'mode': '2 Teams' if s.teams else 'Free-for-All',
            'game': game_display_name(s.game_type),
            'map': (
                'All maps (rotate)'
                if s.map_name == ALL_MAPS
                else bui.Lstr(translate=('mapsNames', s.map_name))
            ),
            'players': str(s.max_players),
        }
        for key, btn in self._value_buttons.items():
            bui.buttonwidget(edit=btn, label=labels[key])
        self._preview_maps = (
            s.available_maps() if s.map_name == ALL_MAPS else [s.map_name]
        )
        self._preview_index = 0
        self._show_preview()

    def _show_preview(self) -> None:
        if not self._map_image or not self._preview_maps:
            return
        count = len(self._preview_maps)
        index = self._preview_index % count
        name = self._preview_maps[index]
        tex = bs.get_map_class(name).get_preview_texture_name()
        if tex is not None:
            bui.imagewidget(edit=self._map_image, texture=bui.gettexture(tex))
        caption = bui.Lstr(translate=('mapsNames', name))
        if count > 1:
            caption = bui.Lstr(
                value='${M} (${I} of ${N})',
                subs=[
                    ('${M}', caption),
                    ('${I}', str(index + 1)),
                    ('${N}', str(count)),
                ],
            )
        self._preview_map = name
        bui.textwidget(edit=self._map_caption, text=caption)

    def _next_preview(self) -> None:
        if len(self._preview_maps) < 2:
            return
        self._preview_index += 1
        self._show_preview()

    def _create(self) -> None:
        if not self.main_window_has_control():
            return
        self._settings.public = False
        self._settings.bots = self._bots_mode
        CreateRoomWindow._last = self._settings
        start_room(self._settings)


class JoinRoomWindow(_BGWindow):
    """Type a room code and join."""

    def __init__(
        self,
        transition: str | None = 'in_right',
        origin_widget: bui.Widget | None = None,
    ):
        width, height = 700.0, 420.0
        super().__init__(
            **_base_window(width, height, transition, origin_widget)
        )
        self._add_header(width, height, 'Join Room')
        bui.textwidget(
            parent=self._root_widget,
            position=(width * 0.5, height - 130),
            size=(0, 0),
            text='Enter the 6-letter room code',
            scale=0.9,
            color=(0.8, 0.85, 0.9),
            h_align='center',
            v_align='center',
        )
        self._code_text = bui.textwidget(
            parent=self._root_widget,
            position=(width * 0.5 - 160, height - 230),
            size=(320, 70),
            text='',
            editable=True,
            max_chars=12,
            scale=1.6,
            h_align='center',
            v_align='center',
            description='Room code',
            autoselect=True,
            on_return_press_call=self._join,
        )
        join = bui.buttonwidget(
            parent=self._root_widget,
            position=(width * 0.5 - 130, 45),
            size=(260, 70),
            autoselect=True,
            color=(0.25, 0.65, 0.35),
            textcolor=(1, 1, 1),
            label='Join',
            text_scale=1.3,
            on_activate_call=self._join,
        )
        bui.containerwidget(
            edit=self._root_widget,
            start_button=join,
            selected_child=self._code_text,
        )

    @override
    def get_main_window_state(self) -> bui.MainWindowState:
        cls = type(self)
        return bui.BasicMainWindowState(
            create_call=lambda transition, origin_widget: cls(
                transition=transition, origin_widget=origin_widget
            )
        )

    def _join(self) -> None:
        code = bui.textwidget(query=self._code_text)
        join_room(code)
