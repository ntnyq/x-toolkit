# Troubleshooting

## No video detected

If the popup cannot read the current tab, select **Retry**. If the extension is disconnected from X, select **Reload page**.

Play the video and choose **Scan again**. If it still does not appear, reload X. Requests completed before installation cannot be captured.

- A `blob:` URL belongs to the player and is not a complete video download URL. The extension looks for the original MP4 in page responses.
- Restricted posts must already be accessible in your signed-in session. The extension does not bypass access restrictions.
- X may change response formats or page structure, requiring parser or selector updates.

## Player shortcuts do not respond

Turn on **Enable player enhancements** and **Keyboard shortcuts** in **Settings → Video player**. Move focus out of any text field, click the video or focus it with `Tab`, then try the [shortcut](./player.md#shortcuts) again.

## The sidebar search box is missing

Choose **Pause** in **Settings → Interface cleanup**. If search returns, keep the sidebar visible, [hide individual sections](./cleanup.md) and choose **Resume**.

## Download an HLS video

Select a version marked **HLS** in the quality menu. The highest quality setting compares pixel count, then bitrate, and prefers MP4 on a tie. If the playlist cannot be inspected, the menu offers automatic HLS selection and defaults to MP4 when available.

Keep the original post visible until each HLS task starts. Allow access to `video.twimg.com` in the task tab when prompted and leave it open until the MP4 is saved. HLS videos and live replays share one workspace and run one at a time. Post videos require a completed, unencrypted H.264 playlist on `video.twimg.com` with fMP4 or MPEG-TS segments and optional AAC audio.

See the [HLS feasibility notes](https://github.com/ntnyq/x-toolkit/blob/main/docs/hls-feasibility.md) for the original format and browser compatibility assessment.

## Save a live replay {#replay}

On the X broadcast page, wait for the player to load, then open the download panel or popup and choose **Download replay**. If the replay is missing, reload the X page and try starting playback. Support covers completed, unencrypted H.264/AAC replays in fMP4 or MPEG-TS on `video.twimg.com` or `prod-fastly-p.video.pscp.tv`. The extension budgets temporary files using the storage quota reported by your browser. Keep the replay task tab open until the browser saves the MP4.

## Resume or retry a task

- Direct MP4 retries reuse the original URL. Images can be retried in the same browser session. Reopen the original post to retry an image after a browser restart, a closed GIF conversion or an HLS video.
- A task marked **Paused** can be resumed or cancelled from the panel.
- If the background stops during an uncertain native download handoff, the task fails with `START_INTERRUPTED`. Check the browser's download list before retrying to avoid a duplicate transfer.
