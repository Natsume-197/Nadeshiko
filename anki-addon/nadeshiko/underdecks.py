"""
The panel under the decks: how many words the reader knows, how much that grew in a week, and how much they know of their
anime. It only shows what `progress.py` has in memory, so it never makes the decks wait, and it changes no card.

`put_under_decks(look, does)`: `look()` gives what there is to show, or None; `does` has what each button of it does.
"""

from __future__ import annotations

import base64
import html
import json
from collections.abc import Callable, Mapping
from functools import cache
from pathlib import Path
from typing import Any

from aqt import gui_hooks, mw
from aqt.deckbrowser import DeckBrowser, DeckBrowserContent
from aqt.qt import QDateTime, QLocale, QTimer

from .choices import UNFOLDED, chosen, is_on
from .progress import Progress
from .texts import language, say

MESSAGE = 'nadeshiko:progress:'

# The colors and the shapes are those of the site. `--g` is what they knew, `--g2` what they have learned in the week, and
# `--b` what is one word away.
STYLE = '''<style>
#nadeshiko-progress { --g: #2f7d5c; --g2: #8fd1b0; --w: #8ecbab; --b: #8fb4c6; --t: rgb(40 30 25 / .09); --i: #232120;
  --m: #64605d; --l: #e4e2df; --p: #fff; --chip: rgb(16 145 100 / .11); --chipi: #1f6b4c; --hover: rgb(40 30 25 / .06);
  box-sizing: border-box; width: min(660px, calc(100vw - 48px)); margin: 0 auto 28px; text-align: start; color: var(--i);
  background: var(--p); border: 1px solid var(--l); border-radius: 12px; overflow: hidden; line-height: 1.35; font-size: 14px; }
.night-mode #nadeshiko-progress { --g: #5fb18b; --g2: #bdf0d6; --w: #3f7d61; --b: #4d7f95; --t: rgb(255 255 255 / .1);
  --i: #ececec; --m: #a8a8a8; --l: #414141; --p: #313132; --chip: rgb(111 192 154 / .15); --chipi: #93d8b5;
  --hover: rgb(255 255 255 / .08); }
#nadeshiko-progress:empty { display: none; }
#nadeshiko-progress * { box-sizing: border-box; }
#nadeshiko-progress p { margin: 0; }
#nadeshiko-progress b { font-weight: 600; }
#nadeshiko-progress button { all: unset; box-sizing: border-box; cursor: pointer; border-radius: 6px; }
#nadeshiko-progress button:focus-visible { outline: 2px solid var(--g); outline-offset: 1px; }
#nadeshiko-progress .m { color: var(--m); }
#nadeshiko-progress .chip { display: inline-block; padding: 2px 8px; border-radius: 6px; background: var(--chip);
  color: var(--chipi); font-size: 12px; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
#nadeshiko-progress .chip.less { background: var(--t); color: var(--m); }
#nadeshiko-progress .bar { display: flex; gap: 2px; height: 8px; border-radius: 9px; overflow: hidden; background: var(--t); }
#nadeshiko-progress .bar i { background: var(--g); }
#nadeshiko-progress .bar i + i { background: var(--g2); }
#nadeshiko-progress .bar.thin { height: 5px; }
#nadeshiko-progress .bar.near i + i { background: var(--b); }
#nadeshiko-progress .head { display: flex; align-items: center; gap: 9px; padding: 12px 12px 12px 20px; }
#nadeshiko-progress .head h2 { margin: 0; font-size: 15px; font-weight: 600; white-space: nowrap; }
#nadeshiko-progress .head img { width: 22px; height: 22px; border-radius: 5px; }
#nadeshiko-progress .head .some { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#nadeshiko-progress .head .site { margin-inline-start: auto; padding: 4px 8px; font-size: 13px; color: var(--m); white-space: nowrap; }
#nadeshiko-progress .head .icon { flex: none; width: 28px; height: 28px; display: grid; place-items: center; color: var(--m); }
#nadeshiko-progress .head .icon + .icon { margin-inline-start: -5px; }
#nadeshiko-progress .head button:hover, #nadeshiko-progress .more:hover { background: var(--hover); color: var(--i); }
#nadeshiko-progress svg { width: 18px; height: 18px; fill: currentColor; }
#nadeshiko-progress .sum { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 14px;
  padding: 0 20px 16px; }
#nadeshiko-progress .big { font-size: 34px; font-weight: 700; letter-spacing: -.02em; line-height: 1.1; font-variant-numeric: tabular-nums; }
#nadeshiko-progress .sum p.m { margin-top: 5px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
#nadeshiko-progress .week { display: flex; align-items: flex-end; gap: 6px; }
#nadeshiko-progress .week span { display: grid; justify-items: center; gap: 4px; flex: 1; min-width: 25px; font-size: 11px; color: var(--m); }
#nadeshiko-progress .week i { display: block; width: 100%; border-radius: 3px; background: var(--w); }
#nadeshiko-progress .week i.still { background: var(--t); }
#nadeshiko-progress .week span:last-child i:not(.still) { background: var(--g); }
#nadeshiko-progress .row { display: flex; gap: 16px; padding: 14px 20px; align-items: center; border-top: 1px solid var(--l); }
#nadeshiko-progress .cover { flex: none; width: 60px; height: 88px; border-radius: 7px; background: var(--t) center/cover;
  box-shadow: 0 3px 10px rgb(0 0 0 / .22); }
#nadeshiko-progress .row > div { flex: 1; min-width: 0; }
#nadeshiko-progress .name { display: flex; align-items: center; gap: 9px; margin-bottom: 7px; }
#nadeshiko-progress .name button { font-size: 15px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#nadeshiko-progress .name button:hover { text-decoration: underline; }
#nadeshiko-progress .name strong { margin-inline-start: auto; font-size: 19px; font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
#nadeshiko-progress .name small { margin-inline-end: 7px; color: var(--m); font-size: 12px; font-weight: 500; }
#nadeshiko-progress .two { display: flex; gap: 22px; margin-top: 11px; font-size: 12.5px; }
#nadeshiko-progress .two > div { flex: 1; min-width: 0; }
#nadeshiko-progress .two p { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 5px; color: var(--m); }
#nadeshiko-progress .two p b { color: var(--i); white-space: nowrap; }
#nadeshiko-progress .more { display: block; width: 100%; padding: 11px 20px; border-top: 1px solid var(--l); border-radius: 0;
  text-align: center; font-size: 13px; font-weight: 600; color: var(--m); }
#nadeshiko-progress .more:focus-visible { outline-offset: -3px; }
#nadeshiko-progress .none { display: flex; align-items: center; gap: 14px; padding: 16px 20px; border-top: 1px solid var(--l); }
#nadeshiko-progress .none button { margin-inline-start: auto; padding: 7px 14px; border-radius: 8px; background: #d63c39; color: #fff;
  font-weight: 600; white-space: nowrap; }
@media (max-width: 560px) {
  #nadeshiko-progress .site, #nadeshiko-progress .name small { display: none; }
  #nadeshiko-progress .head .icon.gear { margin-inline-start: auto; }
  #nadeshiko-progress .week { flex: 1 1 208px; }
  #nadeshiko-progress .two { flex-direction: column; gap: 9px; }
}
</style>'''
# Anki draws its page again when something changes in the collection. What comes from the site only changes this.
SCRIPT = '''<script>
{
  const box = document.getElementById('nadeshiko-progress');
  window.nadeshikoProgress = (page) => {
    const act = box.contains(document.activeElement) && document.activeElement.dataset.act;
    box.innerHTML = page;
    if (act) box.querySelector(`[data-act="${act}"]`)?.focus({ preventScroll: true });
  };
  box.addEventListener('click', (event) => {
    const act = event.target.closest('[data-act]')?.dataset.act;
    if (act) pycmd('%s' + act);
  });
}
</script>''' % MESSAGE
# `mdiCog`, `mdiChevronUp` and `mdiChevronDown` of Material Design Icons (Apache 2.0), as on the site.
GEAR = (
    'M12,15.5A3.5,3.5 0 0,1 8.5,12A3.5,3.5 0 0,1 12,8.5A3.5,3.5 0 0,1 15.5,12A3.5,3.5 0 0,1 12,15.5M19.43,12.97C19.47,12.65 '
    '19.5,12.33 19.5,12C19.5,11.67 19.47,11.34 19.43,11L21.54,9.37C21.73,9.22 21.78,8.95 21.66,8.73L19.66,5.27C19.54,5.05 '
    '19.27,4.96 19.05,5.05L16.56,6.05C16.04,5.66 15.5,5.32 14.87,5.07L14.5,2.42C14.46,2.18 14.25,2 14,2H10C9.75,2 9.54,2.18 '
    '9.5,2.42L9.13,5.07C8.5,5.32 7.96,5.66 7.44,6.05L4.95,5.05C4.73,4.96 4.46,5.05 4.34,5.27L2.34,8.73C2.21,8.95 2.27,9.22 '
    '2.46,9.37L4.57,11C4.53,11.34 4.5,11.67 4.5,12C4.5,12.33 4.53,12.65 4.57,12.97L2.46,14.63C2.27,14.78 2.21,15.05 '
    '2.34,15.27L4.34,18.73C4.46,18.95 4.73,19.03 4.95,18.95L7.44,17.94C7.96,18.34 8.5,18.68 9.13,18.93L9.5,21.58C9.54,21.82 '
    '9.75,22 10,22H14C14.25,22 14.46,21.82 14.5,21.58L14.87,18.93C15.5,18.67 16.04,18.34 16.56,17.94L19.05,18.95C19.27,19.03 '
    '19.54,18.95 19.66,18.73L21.66,15.27C21.78,15.05 21.73,14.78 21.54,14.63L19.43,12.97Z'
)
UP = 'M7.41,15.41L12,10.83L16.59,15.41L18,14L12,8L6,14L7.41,15.41Z'
DOWN = 'M7.41,8.58L12,13.17L16.59,8.58L18,10L12,16L6,10L7.41,8.58Z'
HIGHEST = 46
"""Points of the tallest day."""


def draw(progress: Progress, unfolded: bool, whole: bool) -> str:
    """The inside of the panel. `whole`: with all their titles, and not only the first ones."""
    answer, days = progress.answer, progress.days()
    fold = _button('fold', _icon(DOWN if not unfolded else UP), 'icon', say('fold' if unfolded else 'unfold'), expanded=unfolded)
    tools = _button('settings', _icon(GEAR), 'icon gear', say('settings_here')) + fold
    head = f'<img src="{_logo()}" alt=""><h2>{_safe(say("progress"))}</h2>'
    known, words = _number(answer['known']), _safe(say('known', n=answer['known']))
    grew = _chip(sum(day.grew for day in days), 0, _grew(len(days)))
    if not unfolded:
        more = f'<span class="some"><b>{known}</b> <span class="m">{words}</span></span>{grew}'
        return f'<div class="head">{head}{more}<span style="margin-inline-start:auto"></span>{tools}</div>'
    head += _button('site', _safe(say('open_site')) + ' ↗', 'site')
    total = f'<div><p class="big">{known}</p><p class="m">{words} {grew}</p></div>{_week(days)}'
    return f'<div class="head">{head}{tools}</div><div class="sum">{total}</div>{_titles(progress, whole)}'


def _titles(progress: Progress, whole: bool) -> str:
    answer, few = progress.answer, chosen('progressRows')
    titles = list(enumerate(answer['titles']))  # by its place, which is what its button says
    if not titles:
        if answer['pending']:
            return f'<div class="none m">{_safe(say("counting"))}</div>'
        name, act = ('pin', 'settings') if answer['from'] == 'pinned' else ('pick', 'pick')
        says = f'<p><b>{_safe(say(name))}</b><br><span class="m">{_safe(say("pick_about"))}</span></p>'
        return f'<div class="none">{says}{_button(act, _safe(say("pick_one")))}</div>'
    by_name = chosen('progressOrder') == 'title'
    titles.sort(key=lambda each: each[1]['title'].casefold() if by_name else -each[1]['words'])
    left = len(titles) - few if few else 0
    shown = ''.join(_row(place, title, progress.cover(title)) for place, title in (titles if whole or left <= 0 else titles[:few]))
    if left > 0:
        shown += _button('all', _safe(say('see_fewer') if whole else say('see_all', n=len(titles))), 'more', expanded=whole)
    return shown


def _row(place: int, title: Mapping[str, Any], cover: str | None) -> str:
    picture = f' style="background-image:url(data:image/jpeg;base64,{cover})"' if cover else ''
    name = _button(f'open:{place}', _safe(title['title']), label=title['title'])
    share = f'<strong><small>{_safe(say("of_its_words"))}</small>{_percent(title["words"])}</strong>'
    unique = _small(say('unique'), title['unique'], 1, title['uniqueUp'] or 0)
    sentences = ''
    if title['sentences'] is not None:
        shares = {'known': _percent(title['sentences'], 0), 'nearly': _percent(title['nearly'], 0)}
        sentences = _small(say('sentences'), title['sentences'], 0, title['nearly'], say('sentences_are', **shares))
    return (
        f'<div class="row"><span class="cover"{picture}></span><div><p class="name">{name}{_chip(title["wordsUp"] or 0, 1, _percent_of)}'
        f'{share}</p>{_bar(title["words"], title["wordsUp"] or 0)}<div class="two">{unique}{sentences}</div></div></div>'
    )


def _small(name: str, share: float, places: int, more: float, says: str = '') -> str:
    """With `says`, `more` is what comes after the share, and not the last part of it."""
    bar = _bar(share + more, more, 'thin near') if says else _bar(share, more, 'thin')
    return f'<div title="{_safe(says)}"><p>{_safe(name)}<b>{_percent(share, places)}</b></p>{bar}</div>'


def _bar(share: float, last: float, kind: str = '') -> str:
    """`last`: how much of it is in the lighter color."""
    last = max(0, min(last, share))
    parts = ''.join(f'<i style="width:{part:.1f}%"></i>' for part in (share - last, last) if part)
    return f'<div class="bar {kind}" aria-hidden="true">{parts}</div>'


def _week(days: list[Any]) -> str:
    most = max([1, *(day.grew for day in days)])
    bars, places = '', _locale()
    for day in days:
        # The day in the middle of it, because it does not begin at midnight.
        date = QDateTime.fromSecsSinceEpoch(day.ends - 12 * 3600).date()
        name = places.standaloneDayName(date.dayOfWeek(), QLocale.FormatType.NarrowFormat)
        high, still = max(3, round(day.grew / most * HIGHEST)), '' if day.grew > 0 else ' class="still"'
        says = f'{places.toString(date, QLocale.FormatType.ShortFormat)}: {_signed(day.grew, 0)}'
        bars += f'<span title="{_safe(says)}"><i{still} style="height:{high}px"></i>{_safe(name)}</span>'
    return f'<div class="week">{bars}</div>' if len(days) > 1 else ''


def _chip(grew: float, places: int, says: Callable[[str], str]) -> str:
    """Nothing when it is as it was."""
    much = _signed(grew, places)
    if not any(each in much for each in '123456789'):
        return ''
    return f'<span class="chip{" less" if grew < 0 else ""}">{_safe(says(much))}</span>'


def _grew(days: int) -> Callable[[str], str]:
    return lambda much: say('grew', much=much, n=days) if days > 1 else say('grew_today', much=much)


def _signed(value: float, places: int) -> str:
    return ('−' if value < 0 else '+' if value else '') + _number(abs(value), places)


def _locale() -> QLocale:
    """The numbers are written as the words beside them."""
    return QLocale(language().replace('-', '_'))


def _number(value: float, places: int = 0) -> str:
    return _locale().toString(float(value), 'f', places)


def _percent_of(number: str) -> str:
    return say('percent', much=number)


def _percent(value: float, places: int = 1) -> str:
    return _percent_of(_number(value, places))


def _button(act: str, inside: str, kind: str = '', label: str = '', expanded: bool | None = None) -> str:
    says = f' title="{_safe(label)}" aria-label="{_safe(label)}"' if label else ''
    if expanded is not None:
        says += f' aria-expanded="{json.dumps(expanded)}"'
    return f'<button type="button" class="{kind}" data-act="{act}"{says}>{inside}</button>'


def _icon(path: str) -> str:
    return f'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="{path}"/></svg>'


@cache
def _logo() -> str:
    return 'data:image/png;base64,' + base64.b64encode(Path(__file__).with_name('logo.png').read_bytes()).decode()


_safe = html.escape


class _Panel:
    def __init__(self, look: Callable[[], Progress | None], does: Mapping[str, Callable[..., None]]) -> None:
        self._look, self._does = look, does
        self._whole = False
        gui_hooks.deck_browser_will_render_content.append(self._add)
        gui_hooks.webview_did_receive_js_message.append(self._pressed)

    def draw(self) -> str:
        progress = self._look()
        # Until they have told the site which words they know, there is nothing to say of any title.
        if not progress or not progress.answer or not progress.answer['known']:
            return ''
        return draw(progress, is_on(UNFOLDED), self._whole)

    def refresh(self) -> None:
        if mw.state == 'deckBrowser':
            mw.web.eval(f'window.nadeshikoProgress?.({json.dumps(self.draw())});')

    def _add(self, browser: DeckBrowser, content: DeckBrowserContent) -> None:
        content.stats += f'{STYLE}<div id="nadeshiko-progress">{self.draw()}</div>{SCRIPT}'

    def _pressed(self, handled: tuple[bool, Any], message: str, context: object) -> tuple[bool, Any]:
        if not message.startswith(MESSAGE) or not isinstance(context, DeckBrowser):
            return handled
        act, _, which = message[len(MESSAGE):].partition(':')
        if act == 'all':
            self._whole = not self._whole
            self.refresh()
        elif act in self._does:
            # A window opened from inside a message of a page leaves that page waiting for its answer.
            QTimer.singleShot(0, lambda: self._does[act](*([int(which)] if which else [])))
        return True, None


def put_under_decks(look: Callable[[], Progress | None], does: Mapping[str, Callable[..., None]]) -> Callable[[], None]:
    """Gives what draws it again."""
    return _Panel(look, does).refresh
