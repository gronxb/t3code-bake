# Checks on a device

One list for the phone and the PC. For a run, write down the platform and its version, the commit of
the app and the version or commit of the engine. Each line gets `pass`, `fail` or `not run`. A line
is `pass` only after somebody looked at the picture or the text it names. A fault gets a line in
[bake-native#1170](https://github.com/gronxb/bake-native/issues/1170).

## Before

1. A debug build on the phone, the packaged app on the PC. Only made-up data, never a real server.
2. The test server of `examples/t3-client` in bake-native: `npm run test-server -- 4180 <address>`.
   It prints a pairing link. `<address>` is one that the device reaches.
3. `T` is `http://<address>:4180/test`, called with `curl`. "The thread" is "Cache the product list
   for five minutes".

"Windows" is two runs, both driven through the accessibility interface, without mouse and keyboard. The
one of 25 December 2026 had the packaged app at `89f6630696` with the host of 0.13.0. Lines 4, 7, 8, 10,
16, 18, 19, 21, 23, 25, 27, 28, 31 and 32 are from the one of 26 December, with app and host at
bake-native `2b1bdc90a1`. It was cut short: "not counted" is a line that was begun and not seen to its end.

"iPhone" is the run of 26 December 2026: a debug build of the app at `ee6b13831e` on the iOS 26.4
simulator, with bake-native at `2b1bdc90a1`. The link `threaddesk://` was not run: that build
declared no scheme. The app declares it since then, not run yet.

A second iPhone run of that day had the app at `3197580fd4` and bake-native at `be38c0bc24`, without a
crash. Passed: 5, 7 to 9, 12 with the output of a command, 19 to 25 and 32 in light. New faults: the
Settings page scrolls with its header and tab bar; the first tap after a menu was closed beside it is
lost; texts on glass are blurred (all three were the app, repaired since); the glass has
no shadow above and below the header; "System" follows the phone every second time only (engine,
#1170). Opening "Worked for" away from the end moves the tapped row up by the height of the new ones.
Not run there: 13, 14, 26, 28 to 30, and the content of Git and Files.

The third iPhone run of that day had the app at `61e765253a` and the same engine, without a crash. The
three repairs hold: on the Settings page only the list moves, in each frame of a recording; the first tap
after a menu opens the thread; texts on glass are as sharp as in the list, light and dark. Passed too: 13,
17, 26, 28 to 30, the pages of Files, and the Git menu. Still open: "System", the glass shadows of the
header, the row of "Worked for". New: while the menu of a row is open, a tap at the height of the tab bar
does nothing, a tap on the list closes the menu. "Branches & worktrees" went on loading, because the test
server gave no answer; it has made-up branches and changes since then, not run yet on a device. An app that is
deleted and installed again still knows its servers, because iOS keeps the keychain.

The fourth iPhone run of that day had the app at `8e563953a1` and bake-native at `611b2ecbdf`, packed with
`bake package` from the app's own shell; the key for plain http in the local network was added by hand. Right
now: the numbers of a list, "System" in light and dark, and the menu of a row, which closes at all three
places. Passed too: 5, 6, the Git menu with "More" and the branches, the three answers to an approval, and
"Stop agent?" with a tap beside it and Cancel. Still open: "Worked for" moves the tapped row and all above
it up by 28 points, which was the app's own list adapter and is changed since, not run yet on a device; the
glass shadows of the header end at the upper edge of the page (engine, #1170). New: "Review changes" opens
on an empty comparison of main with main, and "Uncommitted" shows the raw patch with "Native diff view
unavailable"; the row "Ran 2 commands and changed 1 file" stands on the text below it without a gap.

The fifth iPhone run of that day had the app at `e0ad143587` (branch `port/iphone-round-10`) with an engine that
knows `viewportFit` (bake-native#1356, not on its `main` yet). "Worked for": the tapped row moved 0 points on
opening and closing, at the very end of the thread and scrolled up by 99 and 468 points. The shadows of the glass
buttons are whole, and nothing stands under the clock in the list, a thread, Settings, Appearance and "Branch
changes". The menu of a row and "System" are right. Not looked at: the welcome page, following the end again
after a held row while an answer streams, and turning the phone.

On a real iPhone, touched by a script for half an hour, the app at `60705661d2` with bake-native at
`289b76823a` (a debug build) did not crash. Right were: the notice before anything unencrypted is sent,
sending, Korean, long and streamed answers, unsaved text and Back, "Settled", the folds of a diff and two
minutes in the background. Three faults of the app came up and are repaired since, but not run on a phone
yet: a long title ran under the buttons of the bar, "Scroll to end" did not come after a row was opened at
the end of a growing answer, and the first try in the local network said "offline" while iOS asked for it.
Faults of the engine are lines in #1170: a light page after the launch screen when only the app is dark, a
field in a row of Settings that VoiceOver does not find, no swipe back on a page wider than the screen, and
empty rows in "Review changes". Not run: a tap while a list rolls, turning, a start on a dark phone.

"Android" is the second run of 26 December 2026: a debug build of the app at `c587ff4437` on two
emulators, Android 14 (API 34) and Android 9 (API 28), driven by touches, one run each. The engine was
bake-native at `2b1bdc90a1`, which is newer than 0.13.0 and not released, built for `arm64-v8a` only.
A result without a version holds for both. Besides the list, "Sharing & access" and the link
`threaddesk://settings/appearance`, with the app open and closed, passed on both.

Note 1: lines 7, 9 to 13 and 15 to 17 were run once more on both emulators, with the app at `ee6b13831e`
and bake-native at `5ad671b216`. That is the same engine with the repair of `List` from `795a70daf8`.

A third Android run of that day had the app at `25546f46a4` and bake-native at `dc0f1036aa`, on the Android 9
emulator only, without a crash. Seen again: 1, 4, 7, 10, 11, 13, 15 to 17, 21, 22 and 31. In part: 3 (the
notice, then Settings with the server and its threads; the word "Connected" was not seen) and 8 (nothing
overlaps; a long line of code goes past the right edge, and scrolling it was not tried). Back on a provider
with a changed name asks, and "Keep editing" keeps the text. New faults: a start on a dark phone shows one
white frame before the content (#1170), and "Select text" in a file showed "Web page: not in this version".
The second is repaired at `97c016c603`, not run on a device yet. Not proved: Back once more after "Discard".

A run on an Android phone of that day had the app at `eae5fcb874` and bake-native at `ce312bf0d`, driven by
touches over adb, without a crash. Passed: 1, 3 to 5, 7, 8, 10, 11, 13, 16 to 18, 21, 25, 26, 28, 29, 32, 34 and 35. Also: unsaved text asks at Back, "Select text" and the preview of a file work, and "Discard" leaves the page
for good. Not run there: the other fifteen. "Review changes" showed the raw patch. New faults are in #1170: closing a question opens the keyboard again, and
puts the cursor into a field nobody tapped.

A second round on that phone had the app at `79986ab3ee` and bake-native at `289b76823a`. Passed besides: 2, 15, 19, 20, 22
and 27; 24 without "Always allow"; and Back with a closed keyboard, which opens none. "Review changes", light and dark:
the header of a file stays, files fold, the code of all lines moves sideways beside fixed numbers, a changed word is
marked, a file of 600 lines scrolls. Two faults: places stayed empty where more than 24 rows were in view
(engine, #1170: a native `List` never draws more than `initialCount`), and code has no syntax colours, here and in answers, because the
highlighter of the original is compiled C that the port has no module for yet. Still not run on the phone: 6, 9, 12, 14,
23, 30, 31 and 33.

Hosted runners walked the packaged app at `ac2e1a235a` through the accessibility interface and with a mouse
wheel (runs 51942498855 on Windows, 51944694347 on macOS, 27 of 31 checks each). Red on both: 9 and 11, because the
button to the end stays after the list arrived (engine, #1170); 16, because the thread jumps over a whole answer while
it is scrolled up, cause open (#1170); and "Review changes", because the script did not read the left part of that page.
These runs say nothing about how it looks or about Korean typing.

## Pairing and the list

|     | Do                                                 | Must be seen                                                            | Windows | Android                                                      | iPhone                                                       |
| --- | -------------------------------------------------- | ----------------------------------------------------------------------- | ------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| 1   | Open the app for the first time                    | "No environments connected", no error                                   | pass    | pass                                                         | pass                                                         |
| 2   | Add the server with a wrong code                   | A reason in words, nothing saved                                        | not run | pass                                                         | pass                                                         |
| 3   | Add it with the right code                         | First the notice that the connection is not encrypted, then "Connected" | pass    | pass                                                         | pass                                                         |
| 4   | Close the app fully, open it again                 | The list, without pairing again                                         | pass    | pass                                                         | pass                                                         |
| 5   | Hold a row (right click on the PC)                 | Its menu, over everything else; "Pin" pins the row                      | not run | menu pass; pinning not run, the test server does not know it | menu pass; pinning not run, the test server does not know it |
| 6   | Scroll the list with "Settled" open, down and back | No empty places, no jumps                                               | not run | pass                                                         | pass                                                         |

## Thread

|     | Do                                                                                        | Must be seen                                            | Windows                     | Android                                                                                                                                                                                                                                   | iPhone                                                                           |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 7   | Open the thread                                                                           | It stands at its end                                    | pass                        | pass                                                                                                                                                                                                                                      | pass                                                                             |
| 8   | Look at an answer with bold text, inline code, a link, a list, code, a table, Korean      | Words do not touch or overlap, nothing is cut           | pass                        | pass                                                                                                                                                                                                                                      | pass since the fourth run                                                        |
| 9   | Open the thread with 1,040 messages, scroll to the first one with "Load earlier activity" | The row you read stays in its place                     | not run                     | pass with the repaired `List` (note 1); with 0.13.0 it was thrown back 30 to 50 messages, #1170. From the first message "Scroll to end" stands still for 8 to 10 seconds before it arrives                                                | pass with the repaired `List`: earlier messages load by themselves, no jump seen |
| 10  | `T/write?id=cache` at the end of the thread                                               | The answer grows and the end stays in view              | pass (after a sent message) | pass                                                                                                                                                                                                                                      | pass                                                                             |
| 11  | The same after scrolling up by one screen                                                 | The rows stay where they are, a button leads to the end | not run                     | pass                                                                                                                                                                                                                                      | pass                                                                             |
| 12  | Open "Worked for", then a command                                                         | The steps and the output                                | not run                     | steps pass with the repaired `List` (note 1): the row below stays, the tapped row moves by the height of the new one. Output not run: the app shows it only when the server offers `commandOutputStreaming`, and the test server does not | pass; the tapped row stays in its place since the fifth run                      |

## Message field

|     | Do                                                                                                    | Must be seen                                                             | Windows                                            | Android                                          | iPhone |
| --- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------- | ------------------------------------------------ | ------ |
| 13  | Phone: tap the field                                                                                  | It stands on the keyboard, the last message is in view                   | –                                                  | pass                                             | pass   |
| 14  | Type `안녕하세요` with the Korean keyboard                                                            | No lost or doubled letter; Return while a letter is open does not send   | not run: text set by a program proves nothing here | not run: no Korean keyboard on the emulator      | pass   |
| 15  | Type six lines, delete them                                                                           | The field grows and shrinks, the thread stays at its end                 | not run                                            | pass                                             | pass   |
| 16  | Send a message                                                                                        | It appears once, the answer streams                                      | pass                                               | pass                                             | pass   |
| 17  | Send, then press Stop while the answer comes; the app asks "Stop agent?": Cancel, then again and Stop | Cancel changes nothing; Stop ends the answer and the send button is back | not run                                            | pass, the button was drawn after each of 9 stops | pass   |
| 18  | `T/refuse`, send                                                                                      | A reason, and the text is back in the field                              | pass                                               | pass                                             | pass   |
| 19  | Choose another model                                                                                  | Its name in the field, also after opening another thread and coming back | partly: not counted                                | pass                                             | pass   |
| 20  | Type a draft, open another thread, come back                                                          | The draft is there                                                       | not run                                            | pass                                             | pass   |

## Approvals and questions

|     | Do                                                              | Must be seen                                                                                                          | Windows                                   | Android | iPhone |
| --- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------- | ------ |
| 21  | `T/ask?id=cache&kind=command`, "Allow once"                     | The card with a whole border, "Approval" in the list; both go away                                                    | the border is whole; the rest not counted | pass    | pass   |
| 22  | The same with "Decline", and once with "Allow session"          | The card goes away                                                                                                    | "Decline" pass, "Allow session" not run   | pass    | pass   |
| 23  | `kind=long`                                                     | The command scrolls inside the card down to `rm -rf build`, with the hidden character named; the buttons stay in view | partly: not counted                       | pass    | pass   |
| 24  | `kind=options`, each choice once                                | The names and the warning of the server; the card goes away                                                           | "Do not allow" pass, others not run       | pass    | pass   |
| 25  | `kind=questions`: one choice above, two below, "Submit answers" | The button works only when both are answered; then the form goes away                                                 | partly: not counted                       | pass    | pass   |
| 26  | `kind=questions`: own words with the keyboard open              | The field is not covered                                                                                              | not run                                   | pass    | pass   |
| 27  | `kind=gone`                                                     | The app says that it cannot be answered any more                                                                      | pass                                      | pass    | pass   |

## Connection, window and system

|     | Do                                                                                 | Must be seen                                                      | Windows                                                                                  | Android                                                                               | iPhone                                               |
| --- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 28  | `T/drop`, wait 5 s, `T/rename?id=cache&title=New`                                  | The app connects again by itself, "New" is in the list            | pass                                                                                     | pass                                                                                  | pass                                                 |
| 29  | Stop the server for 30 s, start it                                                 | The app says that the server is away, then connects without a tap | not run                                                                                  | pass                                                                                  | pass                                                 |
| 30  | Phone: background for 2 minutes, `T/rename` meanwhile                              | The new title a few seconds after coming back                     | –                                                                                        | pass                                                                                  | pass                                                 |
| 31  | PC: from 1,100 to 520 px and back. Phone: rotate                                   | One column, then two; the same thread stays open                  | pass                                                                                     | pass; one column on a phone on its side, two on a tablet size                         | pass                                                 |
| 32  | Settings, Appearance, Dark; then look at list, thread, card, field, menu           | All text can be read                                              | partly: not counted                                                                      | pass; not checked again: "System" while the phone is dark, the app stayed light there | pass                                                 |
| 33  | With the question "Stop agent?" open, go through the screen with the screen reader | Only the question can be reached                                  | **to check**: the page behind it could be pressed by a program                           | pass, by the accessibility tree, not by TalkBack                                      | the page behind takes no tap; not run with VoiceOver |
| 34  | Remove the server, open the app again                                              | "No environments connected"                                       | not run                                                                                  | pass                                                                                  | pass                                                 |
| 35  | Add a second server, open the app again                                            | Both servers are in the list                                      | not run; by reading it cannot be saved, the safe store takes 2,560 bytes (engine, #1170) | not run                                                                               | not run                                              |
