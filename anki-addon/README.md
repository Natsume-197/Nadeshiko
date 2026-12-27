# Nadeshiko for Anki

An add-on that joins somebody's Anki with their Nadeshiko account. They link it once, by comparing a code, and after that
it works by itself: when Anki opens, after it syncs, after reviewing, when its window comes to the front, and every five
minutes while it is open.

- **The words of their cards** show on the site as known or in progress.
- **Their reviews** count in Nadeshiko's own review too. On request it brings the whole history of a deck.
- **What they save on the site** from a phone, or from any browser, arrives in Anki the next time it opens.
- **Another scene**, a button and a key (Shift+S) while reviewing, puts another sentence with its picture and sound in the
  note.
- **Their decks can be reviewed on Nadeshiko too**, one or several, from a phone or any browser, with its own cards. The answers
  come back to Anki. See below.
- **What they know** is under their decks: how many words, how much that grew in the last days, and how much of each anime.

It needs Anki 25.09 or later, on a computer. What it does is set up on the site: decks, note type, fields. Its window
(Tools → Nadeshiko) says who is connected and how it went, lists the answers that came from the site, and is where
the reader chooses how it looks in Anki.

"Nadeshiko", among the links at the top of Anki, before Sync, opens it too. Its dot says how it goes, and resting the
pointer on it says why:

- **Green:** all is up to date.
- **Amber:** something waits or has failed, such as answers from the site that need Anki to sync first.
- **Red and hollow:** this Anki is not connected.
- **Gray:** the first sync since Anki opened, or a deck that has not gone to the site yet.

The dot is not there while reviewing. Whoever does not want the link takes it away in that window, which stays in the Tools
menu. Anki keeps that choice with the add-on, for all the profiles of the computer.

### Their progress, under the decks

A panel under the list of decks shows how many words the reader knows and how many they learned on each of the last seven
days, and then a row for each anime: how much of what is said in it they know, how much of its different words and, for
members, how many of its sentences they understand. The lighter end of a bar is what grew in a week, and the blue one the
sentences that have only one word to learn. A name opens its page on the site.

Its arrow folds it to one line, and its gear opens what can be chosen:

- **Which anime:** those of their decks on Nadeshiko, those that they are watching, or up to twenty that they pin. Until they
  choose, it is those of their decks, or the ones they are watching if they have none.
- **Order:** the ones they know best first, or by name.
- **How many** are there before "See all".
- **Whether the panel is there.** Tools → Nadeshiko has that one too, and is where it comes back from.

Anki keeps those choices with the add-on, as that of the link, and the pinned ones with the account. The panel only shows. The
site has the figures ready, the add-on asks for them at the end of each sync, and Anki never waits for them: it draws the
last ones it has, with or without network. In the first week there are only the days that are known, and the panel says how
many. It is not there for whoever has not told the site yet which words they know.

## The first time

1. The reader installs it. The next time Anki shows its decks, the window of the add-on opens by itself, only this once.
2. "Connect" opens their browser on a page of Nadeshiko with a code. If it is the one that the window shows, they press
   "Connect" there too.
3. That button is also their yes to what the site has told them: the deck they review most comes to Nadeshiko by itself,
   and the answers they give there go into Anki, after a backup. If FSRS is off, they are asked before it is turned on.
   Whoever does not come from the steps to add a deck may want Anki only for their notes, so they are asked which deck
   comes, if any. The words of that deck go to their vocabulary too, unless they had chosen others.

The deck is there a moment later, and nothing else has to be pressed, in Anki or on the site. So that what is chosen there
is seen at once, the add-on asks the site every three seconds until the deck has gone, ten minutes at most, and for five
minutes after "Settings on Nadeshiko".

## Decks that are reviewed on Nadeshiko too

Anki is the one that decides: the site shows the cards that Anki has for each day, in its order and with its intervals.
Nothing of this happens until the reader has a deck of theirs on the site. They can have ten there, each with up to 20,000
cards, and it needs FSRS. A subdeck comes with its deck, so one that is inside another can't be there apart. If
FSRS is off, the add-on turns it on, as the options of a deck do: for all of them, without moving any date, and
Edit → Undo takes it back. If the reader turns it off later, the deck stops coming, and the site says so and offers to
turn it on again.

**From Anki to the site** go the cards of the next seven days, drawn as Anki draws them, with their pictures, sounds and
fonts. After that, only what changes. It is worked out on a copy of the collection, so Anki can be used meanwhile, and
the copy is deleted at once. When the seven days are over, the site asks the reader to open Anki.

After them, when the reader can review already, goes the list of the whole deck: the word of each card with where it
stands, how much was done on each day, and every answer ever given to it. With it the deck is one more of those they study
on the site: its cards are in their lists with their history, what they did in Anki counts in their figures and on their
calendar, and no word is asked twice. The answers go in parts of thirty days, the newest first, and later only the parts
that have changed: a million of them take twenty seconds the first time, and nothing after that.

**From the site to Anki** come the answers, by themselves, each with its date, its button and the interval the reader was
told, as if they had answered in Anki at that moment. Before that:

- The reader has to stop reviewing on the site: they leave the page, or half a minute goes by without an answer. Until
  then each one can still be undone there. "Sync now" does not wait.
- Anki has to have synced with AnkiWeb in the last hour, if the reader uses it, to know what they did on the phone. If they
  let Anki sync when it opens, the add-on starts that sync itself when their answers are waiting, with the main window or
  ours in front and nothing changed in the last five minutes, since a sync empties Edit → Undo. If it fails, the answers
  wait.
- No card can be on screen.
- Anki makes one of its backups, once a day. If it can't, nothing is written.
- What the cards were like is written to a file, so that it can be taken back.

If a card was also answered in Anki later, that later date stays, unless that was on a phone that had not synced yet: then
both answers are in the history, and the date is the one of the answer from the site. If the card has been deleted, the
answer is dropped.

When something does not look right, such as a computer whose clock is behind, nothing is written and the window says why.

The site's administrators can also stop all that goes into Anki, for every reader at once: answers, notes, other scenes and
FSRS. It is for the day when something goes wrong. The readers go on reviewing, both sides tell them, and what waits goes in
by itself once it is on again.

**To take answers back:**

- Just after they come in, Edit → Undo in Anki undoes the last batch.
- Later, open Tools → Nadeshiko, choose the day in the list and press "Take back". It works for the last fifty times that
  answers came in, in any order. Those answers leave the history and their cards go back to what they were. A card
  answered since keeps its date, and its memory is worked out again without them. They are not offered again.
- If AnkiWeb already has them, Anki will ask which side to keep, because AnkiWeb can't be told that an answer is gone.
  Sync the phone **first**, then choose "Upload" on the computer and "Download" on the phone. What the phone had not sent
  is lost.
- If all else fails, the backup from before is in File → Switch Profile → Open Backup. That one takes back everything
  done since, not only this.

**To stop,** open the settings of the deck on the site and turn off "Keep it in step". From then on the deck is only there:
its cards stay with their dates, their history and the pace they had, but for the ones whose word is not in the
dictionary, and they look like the site's own. Their sentences, pictures and sounds follow while Anki is open: the add-on
sends the notes of those cards, the site finds in them what each card has, and then asks for its files. A large picture is
made smaller first. It can be cut anywhere, and the page of study says how far it is, so that nobody deletes the deck in
Anki too soon. It can be undone, and then the deck is in step again. "Delete deck" takes it away from the site instead,
once all its answers are in Anki. Nothing of this changes anything in Anki. If an Anki does not come for two months, its
decks stop by themselves until the reader says to go on.

## Their words of Nadeshiko in Anki

A switch in the settings of Review, under Anki, off at first, puts the words that the reader learns on Nadeshiko in Anki
too. They go into a deck of their own, "Nadeshiko SRS", with their dates and every answer given so far, and the new ones follow. They
can be reviewed in either place: the answers of each one go to the other.

- The words that came from Anki, or that are in a deck of theirs on the site, are not sent: they are there already. The
  cards that are only listened to are not sent either. Those that are paused go paused.
- The notes have the tag `nadeshiko-srs`, and the same identity as those of the file that Nadeshiko exports, so a word
  that was imported from it is not added again.
- Anki makes a backup first. The answers that come later can be taken back, as those of the decks.
- A note that the reader deletes does not come again, unless they turn the switch off and on.
- With the switch off nothing more goes, and what is in Anki stays there.
- Another Anki that is linked later gets everything from the beginning.

## What it reads, sends and changes

It talks only to `api.nadeshiko.co`, and takes pictures and sounds from `cdn.nadeshiko.co`, unless a developer has set
[another server](#to-try-it-against-a-server-of-your-own).

| It sends | When |
| --- | --- |
| The versions of Anki and of the add-on, and the kind of system | With everything it asks |
| The names of all the decks, note types and fields, which deck they review most, and whether FSRS is on | When they change |
| Of each note in the decks chosen on the site: its number, the fields with the word and its reading, and how well it is known (interval, reviews, lapses, whether it is suspended or a leech) | When it changes, and all of them once a week |
| Of its studied card, if the reader also studies on the site: when it is due, and all its answers | When they change |
| All those cards at once, how their deck is set up, the time zone and the hour a day starts | If the reader asks the site for their whole history |
| Of each deck that is reviewed on the site too: its name, its options, how often each button is used, the time zone and the hour a day starts, and for each card of the next seven days both sides as they look, the style of its template, its dates and its memory | When the reader chooses it, when something changes, and each day |
| Of all the cards of that deck: the word and its reading, when it is due, its interval, reviews and lapses, its memory, and whether it is suspended or left for tomorrow | With them. After that, only the thousands that have changed |
| Of each day that they reviewed that deck: how many answers, words and minutes, with which buttons and at which hours, how many words were new or became known, and how many were remembered | The same |
| Every answer to the cards of that deck: its moment, its button, the intervals before and after it, and how long it took | The same, but only the months that have changed |
| The pictures, sounds, fonts and scripts that those cards use, up to 10 MB each | The ones the site does not have |
| Of each note of a deck that the reader has left only on the site: all its fields, and the pictures and sounds that the site asks for, up to 10 MB each | Once, when they leave it there |
| Of each answer that came from the site: its number in the history, or that its card is gone | On writing it |
| The word of a card and its reading, the language of Anki, and the scenes already shown | On asking for another scene |
| Which anime the panel under the decks shows: whose they are, or the pinned ones | At the end of each sync, and when they choose |
| What is written to look for an anime to pin | On writing it |
| Of each note it was given: its number in Anki, or why it could not be added | On adding it |

A note without the chosen field goes with the one it has instead: one with a usual name (`Word`, `Front`…), or the one in
Japanese that looks most like a word. Of the decks that the reader never put on the site it never sends other fields, tags,
files or templates. It never sends the name of the profile, or anything about AnkiWeb.

It adds notes, with their deck if it is gone, changes the fields of a scene, writes the answers given on the site, and turns
FSRS on for whoever chooses a deck to review there. Each of those is one step of Anki's undo. It never changes the dates of
a card in any other way, nor a template.

What it keeps is in the folder of the Anki profile, and never goes to AnkiWeb or into Anki's backups:

- `nadeshiko.json`: the key of the account and the server that gave it, what is set up on the site, and the text of the scenes it has replaced. The key
  only opens the add-on's own part of the API, and can be taken away on the site. "Disconnect" deletes it, and leaves the
  rest.
- `nadeshiko-sent.json`: what the site already has, by its numbers.
- `nadeshiko-progress.json`: what the panel under the decks shows, with small copies of the covers, and the pinned titles.
  "Disconnect" empties it.
- `nadeshiko-journal`: a file for each time that answers came in, with numbers and dates and no text. It is what "Take
  back" needs, so "Disconnect" leaves it, and the list still works afterwards.
- `nadeshiko-copy`: the copy of the collection. It is only there while a deck is being sent.

Deleting the add-on deletes all of it and its log, and takes the key away on the site. Answers can't be taken back from
the list after that. Anki does not run an add-on that is
turned off, so then all of it stays: turn it on again before deleting it.

## The code

`nadeshiko/addon.py` joins the rest, and each module says at its top what it does. Only Python's standard library and what
Anki brings. What a card or a word means is decided by the server (`packages/nadeshiko-shared/src/ankiCards.ts`), because
a copy of this may stay installed for years. The routes and their shapes are in
`packages/nadeshiko-shared/src/ankiAddon.ts`, those of the deck in `ankiDeck.ts`, and in `ankiKept.ts` those of one that
has left (`kept.py`).

What writes into the history of the reader is in `answers.py` (an answer from another moment, as Anki would have written
it) and `journal.py` (taking it back). Anki has no function made for either, so with a new version run their tests before
anything else. `fsrs.py` saves the options of a deck as Anki's own window does, with what each version has in them.

```bash
python3 -m venv ~/anki-26.11 && ~/anki-26.11/bin/pip install "aqt[qt]==26.11"
cd tests && ~/anki-26.11/bin/python -m unittest        # test_program.py starts Anki itself, without a screen
python3 build.py dist                                  # dist/nadeshiko-1.0.0.ankiaddon, to open with Anki
```

`tests/months.py` says whether all of it together is right. A reader reviews for forty days on the site, on their computer,
or on two, and on their phone. The network fails, Anki goes off halfway, the clocks change, and they suspend, move, forget
or delete cards by hand. All of it is also done, each thing at its moment, in a collection that knows nothing of the site.
In the end every card has to be like its twin there, with the same history: Anki says what is right, not us. Each number
is another reader, who always does the same. `test_months.py` plays four of them with the rest of the tests, in a minute or
two, on Linux and with a C compiler. After changing anything that writes into Anki, play some more. What fails says its
number:

```bash
MONTHS=100-160 ~/anki-26.11/bin/python -m unittest test_months
```

### To try it against a server of your own

In Anki, Tools → Add-ons → Nadeshiko → Config, set `server` to the address of its API, such as `http://localhost:5000`, and
`files` if its pictures and sounds come from somewhere else. `http` is only for this same computer, because the key goes
with everything that is asked. It works at once: the Anki disconnects from the server before, which takes its key back, and
its window says in its title which one it has now.

What you answer on your server goes into that Anki, so use one apart from your own. It opens a collection of its own:

```bash
ANKI_SINGLE_INSTANCE_KEY=try anki -b ~/anki-try
```

**With each new Anki:** the workflow "Anki add-on" tries it by itself, each Monday, with forty of those readers. It also
tries the next one while it is a beta, weeks before the readers have it. If it fails, GitHub mails whoever last changed its
schedule. If it passes, put the new version in `manifest.json` as `max_point_version`, and in the workflow. To stop
accepting an old one, raise `min_point_version`, the version in the workflow, and `OLDEST_ANKI`, which the site shows, in
`packages/nadeshiko-shared/src/ankiAddon.ts`.

**With each version of the add-on:** raise `human_version`, build, and upload the file to AnkiWeb. Raising `OLDEST_ADDON` in
`packages/nadeshiko-shared/src/ankiAddon.ts` stops the older ones, which then ask to be updated.

**If a version does harm:** first stop what goes into Anki, in the site's administration, under Anki. The site refuses, so it
works for all the versions, and in ten minutes at most nothing more goes in anywhere. Then find it, fix it, upload the new
version, raise `OLDEST_ADDON`, and only then turn it on again. What had gone in stays: that is what "To take answers back" is
for.
