# Meme library

Hover over a photo in a post or focus its link and press Tab. Choose **Save as meme**. The first time, allow access to pbs.twimg.com in the extension tab. Only the selected photo is saved. When a quoted photo has its own link, the source points to the quoted post. Use **Edit image details** to rename, tag or group it. Saving identical bytes again opens the same entry through the edit action.

Open **Settings → Meme library**. Select multiple files, drop them on the library or paste an image. GIF, static PNG, JPEG and static WebP files up to 10 MiB and 16 megapixels each are supported. Open the import results to see duplicates and failures. Identical files keep their existing details.

Create and reorder groups under **Groups**. Click a thumbnail to preview the original, edit the name and comma-separated tags, or assign multiple groups. Pin favorite images. Search for 你说得对 using nishuodedui or nsdd. Removing a group keeps its images. Deleting an image requires confirmation.

Originals, thumbnails, names, tags, pins and groups stay in local IndexedDB, shared by all X accounts in this browser profile. The extension does not upload or sync them. Uninstalling clears the library. Keep separate copies of your originals.

When you choose to save a post photo, the extension requests the original from pbs.twimg.com without cookies or a referrer. If the size is unavailable, it tries smaller versions. The pending address and post ID are kept in browser session storage during authorization. The local entry retains the source post ID. This action is unavailable in private windows.

In a post or reply toolbar, choose **Insert meme**. Search by name, alias, tag or pinyin, or select a group. Pinned and recently used images appear first when the search is empty. Click an image or use the arrow keys and Enter. Esc returns to the draft. Once the file is passed to X, the picker closes and restores the cursor. You can keep typing while X prepares the preview. After switching tabs, the picker checks the original draft again. If X collapsed the composer, the picker restores it before attaching the image. Start with no attachments. If the editor changes, download the image and attach it manually. Check the preview before retrying.

Aliases, usage counts and the time of the last confirmed preview stay local. Selecting an image passes the original to X, which may upload it immediately. The extension never publishes the draft.

## Import from the picker

In **Insert meme**, select **Import image** at the top and choose one local file. The picker switches to All and shows the matching card first, including for duplicates. Click the card to attach it to X. Use the group menu to filter. Esc closes the open menu first.

## Quick search

At the start of a line or after a space in an empty-attachment post or reply, type `:keyword` or `：keyword`. For example, try `:huigun` with the Developer life pack installed. Up to four local matches appear after composition ends. Use ↑ and ↓ to choose, Enter or a click to attach, and Esc to dismiss without changing the text. Choosing an image may upload it to X. The shortcut is removed only after a preview appears and the draft and caret are unchanged. Check the text before posting.

## Back up and restore

In **Settings → Meme library**, expand **ZIP backup and restore**. Choose **Export library** or select a group first to export only that group. Search filters do not affect the export. A group ZIP includes only the selected membership. Export before uninstalling or clearing extension data.

Choose **Import ZIP** and review new images, duplicates and damaged entries. Cancel leaves your library unchanged. **Confirm merge** skips damaged images and keeps the local name and pin for identical originals. Tags, aliases and group memberships are combined. Groups with matching names are shared. New groups follow existing ones. A storage failure rolls back the merge.

ZIP backups are unencrypted and include originals, names, tags, aliases, groups, pins and creation times. Source post IDs and usage history are omitted. Keep the file private. Each ZIP supports up to 5,000 images, a 4 MiB manifest and 256 MiB total uncompressed. Split larger libraries by group.

## Featured packs

Open **Settings → Meme library → Featured packs → Developer life** and install v2. Search for Deploy, Rollback or Fixed in the composer, even offline. Roll back to v1 for the first two images or update to v2 for all three. Choose **Save a copy** to include an image in your personal ZIP backup and keep it after removing the pack.

The sample is bundled. Builds configured for a CDN request the catalog and previews when you expand the section and fetch originals for installation or version changes. Requests omit credentials, search terms, post IDs and personal images. Installed packs are cached locally.

## GIF

GIF thumbnails are still images. Open the item in settings to stop or replay it. With reduced motion enabled, playback starts on request. GIFs can contain up to 350 frames and 100 million pixels in total (width × height × frames). Attachments and ZIP backups keep the original file. Animated PNG and WebP are unsupported.

After saving an X animation as GIF, select **Save as meme** on the conversion page. If the button is unavailable, import the saved file in the meme library.
