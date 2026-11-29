# Released under the MIT License. See LICENSE for details.
#
"""Bots that keep a lone player company until a real player joins."""

from __future__ import annotations

import random
import weakref
from typing import TYPE_CHECKING

import bascenev1 as bs

from bascenev1lib.actor.spazbot import (
    SpazBotSet,
    BrawlerBot,
    BomberBot,
    ChargerBot,
    SpazBotDiedMessage,
)

if TYPE_CHECKING:
    from typing import Any

# Fighters (players plus bots) a room keeps busy at most; bots run on the
# host's browser, so this stays small.
TARGET_FIGHTERS = 4
BOT_TYPES = [BrawlerBot, BomberBot, ChargerBot]

# Game types where bots make sense as opponents.
BOT_GAMES = {
    'bascenev1lib.game.deathmatch.DeathMatchGame',
    'bascenev1lib.game.elimination.EliminationGame',
    'bascenev1lib.game.kingofthehill.KingOfTheHillGame',
}


def bots_wanted(fighters_target: int, players: int) -> int:
    """Bots only keep a lone player company; they leave once a friend joins."""
    if players >= 2:
        return 0
    return max(0, fighters_target - players)


class BotFiller:
    """Keeps (target - players) bots alive in a game activity."""

    def __init__(self, activity: bs.GameActivity, target: int) -> None:
        # Weak, so a finished game can be freed and the menu can load.
        self._activity = weakref.ref(activity)
        self._target = min(target, TARGET_FIGHTERS)
        self._bots = SpazBotSet()
        self._timer = bs.Timer(2.0, bs.WeakCallStrict(self._update), repeat=True)

    def _spawn_pos(self, activity: bs.GameActivity) -> tuple[float, float, float]:
        pts = activity.map.ffa_spawn_points or activity.map.spawn_points
        pt = random.choice(pts)
        return (pt[0], pt[1] + 1.0, pt[2])

    def _update(self) -> None:
        activity = self._activity()
        if activity is None or activity.has_ended():
            self._timer = None
            return
        want = bots_wanted(self._target, len(activity.players))
        living = self._bots.get_living_bots()
        have = len(living) + getattr(self._bots, '_spawning_count', 0)
        if have < want:
            self._bots.spawn_bot(
                random.choice(BOT_TYPES), pos=self._spawn_pos(activity), spawn_time=1.0
            )
        elif len(living) > want:
            living[-1].handlemessage(bs.DieMessage(immediate=True))


def install(activity: bs.GameActivity) -> BotFiller | None:
    """Start bots for this game if the current room wants them."""
    from bauiv1lib import bgrooms

    room = bgrooms.CURRENT_ROOM
    if room is None or not room.bots:
        return None
    cls = type(activity)
    name = f'{cls.__module__}.{cls.__qualname__}'
    if name not in BOT_GAMES:
        return None
    return BotFiller(activity, room.max_players)


def credit_bot_kill(activity: bs.GameActivity, msg: Any) -> bool:
    """In Deathmatch a bot kill counts like a player kill."""
    if not isinstance(msg, SpazBotDiedMessage):
        return False
    killer = msg.killerplayer
    if killer is None or not killer.exists():
        return True
    killer.team.score += 1
    return True
