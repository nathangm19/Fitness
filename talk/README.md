# Talk Lab

Record a talk, a story or a comedy bit on the phone. Get the delivery numbers, fix the transcript,
and hand both to Claude for the content coaching. Live at https://nathangm19.github.io/Fitness/talk/
once merged.

## Modes

| Mode | Brief | Claude judges |
|---|---|---|
| Speaking | a point, meeting update or short talk, 1 to 3 min | point in the first 30 s, structure, plain words, close or ask |
| Story | one Homework for Life story, 2 to 5 min | five-second moment, open on the opposite, stakes, scenes, slow the turn, end on the change |
| Comedy | one bit, 30 s to 3 min; a listener taps **Laugh** | setup, punch word last, tags, word economy, point of view |

## What it measures

| Check | How | Ties to |
|---|---|---|
| Length | first word to last word | |
| Pace | words over minutes | cadence |
| Fillers per minute | um, uh, like, you know, I mean, kind of... ("like" and "right" count half) | word retrieval |
| Stalls per minute | silences of 2 s or more | word retrieval |
| Average run between pauses | speech between pauses of 0.6 s or more | staccato bursts |
| Sentence-end drop | last 0.3 s of each phrase vs the rest, in dB | trailing off |
| Loudness variety | spread of phrase loudness, in dB | flat delivery |
| Laughs per minute | Laugh taps (comedy) | |

Targets are starting points; change them in `core.js` (`MODES`).

## Privacy and limits

- Loudness is measured on the phone. The transcript uses the browser's speech-to-text, which on
  Android Chrome goes through Google. No speech-to-text? Type or paste the transcript after.
- Speech-to-text drops many "um"s, so fillers read low. Edit the transcript to add them back.
- Loudness numbers depend on the room. Same spot, same distance each time makes the trend fair.
- Recordings are not saved; history keeps the numbers and the transcript on the phone (`talk-v1`).

## Files

- `core.js`: counting and scoring, modes, the Claude prompt
- `app.js`, `app.css`, `index.html`: the page
- `verify.mjs`: `node talk/verify.mjs` from the repo root (Playwright; uses Chromium's fake mic)
- `sw.js`, `manifest.webmanifest`, icons: offline shell and home-screen install
