# Video player

Open **Settings → Video player** and turn on **Enable player enhancements**. This option is off by default.

## Set playback defaults

Choose a speed from 0.5× to 2× for new videos and decide whether they should loop. To change just the video you're watching, use **Player tools** on the video.

With enhancements enabled, X Toolkit remembers your volume and mute settings and pauses a video after it has been completely off screen for half a second. You can turn off either behavior separately.

![Playback speed and resume options in dark mode](/screenshots/en/player.webp)

## Use keyboard shortcuts {#shortcuts}

Expand **Keyboard shortcut reference** at the bottom of the video player settings to see all nine shortcuts, even when player enhancements are off.

Click the video or press `Tab` to focus it. You can switch **Keyboard shortcuts** and **Show player tools button** on or off independently in settings.

| Key       | Action                                                             |
| --------- | ------------------------------------------------------------------ |
| Space     | Play or pause                                                      |
| ← / →     | Go back or forward 5 seconds                                       |
| ↑ / ↓     | Raise or lower the volume by 5%                                    |
| M         | Mute or unmute                                                     |
| `[` / `]` | Decrease or increase playback speed                                |
| P         | Toggle picture in picture in supported browsers                    |
| S         | Save the current frame as a PNG                                    |
| D         | Download the current video when X Toolkit can match it to the post |
| Esc       | Close player tools                                                 |

Pause on the frame you want before pressing `S`. If the frame has yet to load, play the video briefly and try again. Content protection or cross-origin restrictions can prevent screenshots.

To compare resolutions before downloading, open the [video quality menu](./downloads.md).

## Resume playback {#resume}

Under **Resume playback**, choose **Automatically** or **Ask first**. The default is **Off**. Start the same video manually to resume. After automatic recovery, choose **Start over** to return to the beginning.

Positions are saved from 5 seconds into ordinary videos lasting at least 30 seconds. Autoplay previews, GIFs and live streams are excluded. Positions are removed at 95% playback or with less than 5 seconds left. Each X account keeps up to 2,000 positions locally for 90 days. Clear them in the video player settings.
