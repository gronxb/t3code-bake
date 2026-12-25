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

"Windows" is the run of 25 December 2026: the app at `89f6630696`, packaged, with the host of 0.13.0.
It was driven through the accessibility interface, without mouse and keyboard.

"Android" is the run of 26 December 2026: a debug build on an emulator with Android 14 (API 34), the
engine of 0.13.0, driven by touches. The app was at `99dc44afec` with the repair of line 15; lines 1,
3, 7 to 9, 13, 16, 19 to 22 and 33 were seen a few commits before that.

## Pairing and the list

|     | Do                                                 | Must be seen                                                            | Windows | Android                                                      |
| --- | -------------------------------------------------- | ----------------------------------------------------------------------- | ------- | ------------------------------------------------------------ |
| 1   | Open the app for the first time                    | "No environments connected", no error                                   | pass    | pass                                                         |
| 2   | Add the server with a wrong code                   | A reason in words, nothing saved                                        | not run | pass                                                         |
| 3   | Add it with the right code                         | First the notice that the connection is not encrypted, then "Connected" | pass    | pass                                                         |
| 4   | Close the app fully, open it again                 | The list, without pairing again                                         | pass    | pass                                                         |
| 5   | Hold a row (right click on the PC)                 | Its menu, over everything else; "Pin" pins the row                      | not run | menu pass; pinning not run, the test server does not know it |
| 6   | Scroll the list with "Settled" open, down and back | No empty places, no jumps                                               | not run | pass                                                         |

## Thread

|     | Do                                                                                        | Must be seen                                            | Windows                                          | Android                                                                                                                |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| 7   | Open the thread                                                                           | It stands at its end                                    | pass                                             | pass                                                                                                                   |
| 8   | Look at an answer with bold text, inline code, a link, a list, code, a table, Korean      | Words do not touch or overlap, nothing is cut           | **fail**: words overlap before a change of style | **fail**: no overlap, but the last line of a code box is cut and the number of a list item stands beside its last line |
| 9   | Open the thread with 1,040 messages, scroll to the first one with "Load earlier activity" | The row you read stays in its place                     | not run                                          | **fail**: thrown back 30 to 50 messages, #1170                                                                         |
| 10  | `T/write?id=cache` at the end of the thread                                               | The answer grows and the end stays in view              | pass (after a sent message)                      | pass                                                                                                                   |
| 11  | The same after scrolling up by one screen                                                 | The rows stay where they are, a button leads to the end | not run                                          | **fail**: the rows stay and the button works, but it is not drawn                                                      |
| 12  | Open "Worked for", then a command                                                         | The steps and the output                                | not run                                          | steps pass; output not seen, only the command                                                                          |

## Message field

|     | Do                                                                                                    | Must be seen                                                             | Windows                                            | Android                                                                                                   |
| --- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 13  | Phone: tap the field                                                                                  | It stands on the keyboard, the last message is in view                   | –                                                  | pass                                                                                                      |
| 14  | Type `안녕하세요` with the Korean keyboard                                                            | No lost or doubled letter; Return while a letter is open does not send   | not run: text set by a program proves nothing here | not run: no Korean keyboard on the emulator                                                               |
| 15  | Type six lines, delete them                                                                           | The field grows and shrinks, the thread stays at its end                 | not run                                            | pass, after a repair in `src/platform/reanimated.tsx`                                                     |
| 16  | Send a message                                                                                        | It appears once, the answer streams                                      | pass                                               | pass                                                                                                      |
| 17  | Send, then press Stop while the answer comes; the app asks "Stop agent?": Cancel, then again and Stop | Cancel changes nothing; Stop ends the answer and the send button is back | not run                                            | **fail**: Cancel and Stop do what they say, but the button at the end of the field is sometimes not drawn |
| 18  | `T/refuse`, send                                                                                      | A reason, and the text is back in the field                              | not run                                            | pass                                                                                                      |
| 19  | Choose another model                                                                                  | Its name in the field, also after opening another thread and coming back | not run                                            | pass                                                                                                      |
| 20  | Type a draft, open another thread, come back                                                          | The draft is there                                                       | not run                                            | pass                                                                                                      |

## Approvals and questions

|     | Do                                                              | Must be seen                                                                                                          | Windows                                                             | Android                                                                                       |
| --- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 21  | `T/ask?id=cache&kind=command`, "Allow once"                     | The card with a whole border, "Approval" in the list; both go away                                                    | **fail**: right and bottom border missing; the answer itself passes | pass                                                                                          |
| 22  | The same with "Decline", and once with "Allow session"          | The card goes away                                                                                                    | "Decline" pass, "Allow session" not run                             | pass                                                                                          |
| 23  | `kind=long`                                                     | The command scrolls inside the card down to `rm -rf build`, with the hidden character named; the buttons stay in view | the card passes, scrolling and the last line not run                | pass                                                                                          |
| 24  | `kind=options`, each choice once                                | The names and the warning of the server; the card goes away                                                           | "Do not allow" pass, others not run                                 | pass                                                                                          |
| 25  | `kind=questions`: one choice above, two below, "Submit answers" | The button works only when both are answered; then the form goes away                                                 | one choice pass, the rest not run                                   | pass                                                                                          |
| 26  | `kind=questions`: own words with the keyboard open              | The field is not covered                                                                                              | not run                                                             | **fail**: the first field stays in view, the last one ends below the visible part of the card |
| 27  | `kind=gone`                                                     | The app says that it cannot be answered any more                                                                      | not run                                                             | pass                                                                                          |

## Connection, window and system

|     | Do                                                                                 | Must be seen                                                      | Windows                                                        | Android                                                                              |
| --- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 28  | `T/drop`, wait 5 s, `T/rename?id=cache&title=New`                                  | The app connects again by itself, "New" is in the list            | "Connected" again pass, the new title not seen                 | pass                                                                                 |
| 29  | Stop the server for 30 s, start it                                                 | The app says that the server is away, then connects without a tap | not run                                                        | pass                                                                                 |
| 30  | Phone: background for 2 minutes, `T/rename` meanwhile                              | The new title a few seconds after coming back                     | –                                                              | pass                                                                                 |
| 31  | PC: from 1,100 to 520 px and back. Phone: rotate                                   | One column, then two; the same thread stays open                  | pass                                                           | pass; one column on a phone on its side, two on a tablet size                        |
| 32  | Settings, Appearance, Dark; then look at list, thread, card, field, menu           | All text can be read                                              | settings and list pass, the others not run                     | text pass; two icons, the system bar and the navigation bar keep their light colours |
| 33  | With the question "Stop agent?" open, go through the screen with the screen reader | Only the question can be reached                                  | **to check**: the page behind it could be pressed by a program | pass, by the accessibility tree, not by TalkBack                                     |
| 34  | Remove the server, open the app again                                              | "No environments connected"                                       | not run                                                        | pass                                                                                 |
