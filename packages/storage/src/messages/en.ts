// SPDX-License-Identifier: GPL-3.0-or-later

// Messages of the storage layer in English (namespace "storage"). Keys must match
// nb.ts; `pnpm check` compares them.

export default {
  "notice.file-unreadable":
    "“{name}” could not be read. The file may have been moved, or Galatsa may not have permission to open it.",
  "notice.file-not-galatsa": "“{name}” is not a Galatsa presentation.",
  "notice.file-damaged":
    "“{name}” is damaged and cannot be opened. This can happen if saving was interrupted, or if the file was not copied completely.",
  "notice.file-newer-version":
    "“{name}” was made with a newer version of Galatsa. Update Galatsa to open it.",
  "notice.file-too-large": "“{name}” is too large for Galatsa to open.",
  "notice.file-unsupported":
    "“{name}” uses a feature Galatsa does not support, such as encryption.",
  "notice.stored-damaged":
    "The copy Galatsa kept of this presentation is damaged and cannot be opened.",
  "notice.stored-missing": "Galatsa no longer has a copy of this presentation.",
  "notice.storage-unavailable":
    "Galatsa cannot use the browser’s storage. Your work is not saved automatically.",
  "notice.open-cancelled":
    "Opening “{name}” was cancelled. Nothing of it was kept, and the file is unchanged.",
  "notice.open-storage-full":
    "“{name}” could not be opened: there is no room in the storage for its images and media files. The file is unchanged. Free some space and try again.",
  "notice.open-storage-failed":
    "“{name}” could not be opened, because Galatsa could not put its images and media files in the storage. The file is unchanged. Try again.",
  "notice.restored-previous-copy":
    "The latest copy Galatsa kept was damaged. Your work was restored from the copy before it, with the changes made since.",
  "notice.changes-lost":
    "{count, plural, one {One saved change was damaged and could not be restored.} other {# saved changes were damaged and could not be restored.}}",
  "notice.changes-incomplete":
    "Some changes could not be shown, because changes they depend on are missing.",
  "notice.merge-identity-lost":
    "This presentation can no longer be merged with other copies of it. You can still bring in content from another copy.",
  "notice.file-upgraded":
    "The file was made with an older version of Galatsa and was updated.",
  "notice.document-recovered":
    "Part of the file was damaged. The presentation was recovered from its editing history.",
  "notice.content-quarantined":
    "The presentation holds content this version of Galatsa does not show. It is kept as it is.",
  "notice.assets-damaged":
    "{count, plural, one {One image or media file is damaged and is shown as missing.} other {# images or media files are damaged and are shown as missing.}}",
  "notice.assets-missing":
    "{count, plural, one {One image or media file is missing.} other {# images or media files are missing.}}",
  "notice.autosave-failed":
    "Your latest changes could not be saved. Galatsa keeps trying. Do not close the window until this message is gone.",
  "notice.storage-full":
    "The storage is full, so Galatsa cannot save your changes automatically. You can go on working, and save the presentation as a file. Free some space to turn autosave back on.",
  "notice.autosave-newer-version":
    "Someone is editing this presentation with a newer version of Galatsa. This version can no longer save it.",
  "notice.save-failed": "“{name}” could not be saved. The file you had is unchanged.",
  "notice.save-verify-failed":
    "“{name}” was saved, but reading it back gave something else. Save again, or choose another place.",
  "notice.save-downloaded":
    "“{name}” was handed to the browser as a download. Galatsa cannot check that it arrived, so the presentation still counts as not saved to a file. Check your downloads folder.",
  "notice.save-download-failed":
    "The download of “{name}” could not be started. Your work is still kept in Galatsa.",
  "notice.save-too-large":
    "The presentation cannot be saved as a file: the document itself, or the number of files in it, is larger than Galatsa can open again.",
  "notice.save-newer-version":
    "This presentation needs a newer version of Galatsa, so this version cannot save it.",
  "notice.save-no-merge-state":
    "The file was saved, but without the history that lets it be merged with other copies.",
  "notice.save-without-previews":
    "The file was saved without the smaller copies of its images, because it would have had too many parts with them. It opens more slowly; nothing of the presentation is missing.",
  "notice.save-assets-left-out":
    "{count, plural, one {The file was saved without “{name}”, because Galatsa no longer has it, or it was damaged.} other {The file was saved without these files, because Galatsa no longer has them, or they were damaged: {name}.}}",
  "notice.save-out-of-memory":
    "“{name}” could not be saved, because the computer did not have enough memory for it. The file you had is unchanged, and your work is kept in Galatsa. Close other programs and try again.",
  "notice.save-cancelled":
    "Saving “{name}” was cancelled. The file you had is unchanged, and your work is kept in Galatsa.",
  "notice.save-file-system-limit":
    "“{name}” could not be saved there: the file is 4 GB or larger, and the file system there does not take files that large. USB sticks and memory cards are often formatted as FAT32, which takes files up to 4 GB. The file you had is unchanged. Save it somewhere else, for example on the computer's own disk.",
  "notice.save-store-no-answer":
    "The file was not saved, because Galatsa's store did not answer in time when “{name}” was to be fetched. The file you had is unchanged, and your work is kept in Galatsa. Try saving again in a little while.",
  "notice.save-large-file":
    "“{name}” is 4 GB or larger. USB sticks and memory cards formatted as FAT32 do not take files that large. To move it on a USB stick, the stick must be formatted as exFAT or NTFS.",
  "notice.save-media-folder-unavailable":
    "The folder “{name}” beside the file could not be made or written to. Nothing has changed: the presentation is still one file with everything in it.",
  "notice.save-media-in-file":
    "The folder “{name}” could not be reached, or some media files could not be written there. The file was saved with every reference, and the new media files were put in the file itself. They move to the folder the next time you save and it is there.",
  "notice.save-media-missing":
    "{count, plural, one {The file was not written, because this media file is missing or damaged: {name}.} other {The file was not written, because these media files are missing or damaged: {name}.}} Point out the folder with the media files, or choose to go on without them.",
  "notice.media-checked": "Every media file in the folder was read through and is whole.",
  "notice.media-check-failed":
    "{count, plural, one {This media file in the folder is not whole and is not used: {name}.} other {These media files in the folder are not whole and are not used: {name}.}} Where Galatsa had a whole copy, the damaged file was given the name “.damaged” and the whole one written in its place.",
  "notice.version-unreadable":
    "This version of the presentation could not be read. It may be damaged. The presentation has not been changed.",
  "notice.version-not-saved":
    "Galatsa could not keep the version. The presentation has not been changed.",
  "recovery.heading": "Unsaved work",
  "recovery.offer":
    "“{title}” was not closed properly. The last change was made {when, date, medium} at {when, time, short}. Do you want to continue where you left off?",
  "recovery.untitled": "Untitled presentation",
  "recovery.restore": "Restore",
  "recovery.later": "Not now",
  "recovery.dismiss": "Keep it, but don’t ask again",
  "recovery.dismiss.detail":
    "“{title}” stays in Galatsa’s list of presentations with the restored work, and you will not be asked about it again.",
  "recovery.discardChanges": "Discard the changes",
  "recovery.discardChanges.detail":
    "The changes made after “{name}” was last saved, {when, date, medium} at {when, time, short}, will be lost. Galatsa opens the file as it was then. Downloads made since do not count as saves.",
  "recovery.delete": "Delete the presentation",
  "recovery.delete.detail":
    "“{title}” has never been saved as a file. Deleting it removes the whole presentation from Galatsa, not only the latest changes. This cannot be undone.",
  "lastGood.offer":
    "Galatsa kept a copy of “{name}” from {when, date, medium} at {when, time, short}. Do you want to open the copy?",
  "lastGood.open": "Open the copy",
  "status.saving": "Saving…",
  "status.saved": "Saved {when, time, short}",
  "status.unsavedToFile": "Changes not saved to the file",
  "status.failed": "Not saved",
  "media.missing":
    "{count, plural, one {One media file is missing: {name}.} other {{count} media files are missing: {name}.}} Galatsa looked in the folder “{folder}” beside the presentation file. The presentation shows still pictures where they are missing.",
  "media.notReached":
    "Galatsa cannot reach the folder “{folder}” with this presentation's media files. The presentation shows still pictures where they are missing.",
  "media.damaged":
    "{count, plural, one {This media file in the folder “{folder}” is of the wrong size or content and is not used: {name}.} other {These media files in the folder “{folder}” are of the wrong size or content and are not used: {name}.}}",
  "media.pointOut": "Point out the folder",
  "media.grantAccess": "Give access to the folder",
  "media.check": "Check the media",
  "media.checked": "All the media files in the folder are whole.",
};
