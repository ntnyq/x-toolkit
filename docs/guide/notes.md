# Private notes

Sign in to X in a regular window. Select the notebook beside a post author, on a profile or in a user hover card to view or edit a private note. You can keep editing after the card disappears. The icon appears when the extension can identify both accounts.

Open an X profile in a regular window while signed in. Select the notebook in the extension popup or floating panel. You can also select the notebook next to an account in your [synced following list](./relationships.md). If the extension cannot identify both accounts, reload the profile and retry.

Enter an identity, a reason for following or a group, then select **Save**. For example, give a maintainer the groups `Vue, Open source`. Separate names with commas or select existing groups. Each note supports up to 12 groups of 32 characters each. Names that differ only by case count as one group.

Open **Settings → Private notes** and choose an X account. Search by handle, identity, reason or group and filter by group. Select the pencil to read the full note, edit it or confirm deletion. Removing a group from its last note removes the group from the filter.

The extension stores both account IDs and handles, your notes, groups, revision IDs and update times in local IndexedDB until you delete the notes or uninstall the extension. Numeric IDs keep notes separate across accounts and username changes. Only the extension editor displays your notes. The extension never sends them to X, includes them in following exports or syncs them through the browser. Clearing a following list preserves notes. Anyone using this browser profile can read them.
