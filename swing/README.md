# Swing Lab

Film a tennis forehand or a golf swing on the phone, track the body, get the numbers to coach from, and hand them
to Claude for the fixes. Built for Nate and Ishmael. Live at https://nathangm19.github.io/Fitness/swing/
once merged.

## How it works

1. **Film** from behind (fence or tripod, waist height, landscape, whole body in frame). 5 to 10
   forehands, 20 seconds max.
2. **Track.** MediaPipe Pose runs on the phone, about 30 frames a second of video. The video never
   leaves the phone. First open downloads the pose model (about 6 MB).
3. **Find the swings.** Each forehand is a spike in hitting-wrist speed; contact is the peak.
4. **Score** each swing, average them, and check each number against a target range:

| Check | How it's measured | Target |
|---|---|---|
| Unit turn | how narrow the shoulders get (side-on) in the 1.2 s before contact | 35%+ |
| Knee bend at load | smallest knee angle before contact | 110 to 155° |
| Hitting elbow at contact | shoulder-elbow-wrist angle | 100 to 180° |
| Contact height | hip level 0%, shoulder level 100% | 15 to 100% |
| Head movement | nose travel around contact, in torso lengths | 0.15 or less |
| Finish | how high the hand gets toward the opposite shoulder after contact | 60%+ |
| Stance width | ankles apart over shoulder width | 1.2 to 3× |

5. **Coach.** Save the contact-frame picture, copy the prompt, paste both into Claude.
6. **History** keeps each session's averages on the phone (`swing-v1` in browser storage).

The ranges are starting points, not gospel. Change them in `core.js` (`SPORTS.tennis_forehand`)
to match what Ishmael's coach teaches.

## Limits (v1)

- One camera, 2D. Numbers depend on the camera being behind the player. Contact out in front
  can't be seen from behind; that needs a side-on clip (a weekend add).
- Contact is taken as peak wrist speed, which is close to, not exactly, ball strike.
- Tested on made-up landmark data and an empty clip, not yet on a real forehand. First real
  clip is the real test.

## Files

- `core.js`: all geometry and scoring, sport settings, the Claude prompt
- `app.js`, `app.css`, `index.html`: the page
- `verify.mjs`: `node swing/verify.mjs` from the repo root (Playwright + ffmpeg for the page test)
- `sw.js`, `manifest.webmanifest`, icons: offline shell and home-screen install

## Golf swing

Pick **Golf swing** at the top. Film face-on (camera level with the hands, straight in front of the
chest). Impact is peak hand speed; the top is where the hands are highest; address is where the
hands were last still.

| Check | How it's measured | Target |
|---|---|---|
| Tempo | backswing time over downswing time | 2.3 to 3.7 : 1 (tour average about 3) |
| Shoulder turn at the top | how narrow the shoulders get at the top vs address | 40%+ |
| Lead arm at the top | lead shoulder-elbow-wrist angle | 150 to 180° |
| Head sway | most sideways head travel, address to impact, in torso lengths | 0.2 or less |
| Hip shift at impact | hips toward the target, in shoulder widths | 0.05 to 0.6 |
| Finish height | hands at shoulder level is 100% | 100%+ |
| Weight at finish | 0% hips over trail foot, 100% over lead foot | 60%+ |

Same limits: one camera, 2D, face-on only. Spine angle and swing plane need a down-the-line clip.

## Adding a sport

A new entry in `SPORTS` in `core.js`, plus a scoring function if the checks need new geometry.
