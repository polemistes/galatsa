// SPDX-License-Identifier: GPL-3.0-or-later

// Text of the editor in English (namespace "editor"). Keys must match nb.ts;
// `pnpm check` compares them. The words of the interface: docs/terminology.md.

/** The word for a rectangle of the canvas ("visible area": the one on screen), written once so it can be changed. */
const AREA = "area";

export default {
  "canvas.label": "Canvas",
  "file.type": "Galatsa presentation",
  "document.untitled": "Untitled presentation",
  "action.saveAsFile": "Save as file",
  "action.close": "Close the presentation",
  "action.dismissNotice": "Dismiss the message",
  "status.opening": "Opening…",
  "status.closing": "Closing the presentation…",
  "status.closed": "The presentation is closed.",
  "status.savingFile": "Saving as a file…",
  "status.notStored": "Not saved – save as a file",
  "status.noStorage":
    "The browser’s storage cannot be used. Your work is not saved automatically; save the presentation as a file.",
  "close.heading": "Not everything is saved",
  "close.detail":
    "Some changes are not yet stored in the browser. Save the presentation as a file before closing, so nothing is lost.",
  "close.anyway": "Close without saving",
  "close.keepOpen": "Keep it open",
  "conflict.heading": "The file has changed elsewhere",
  "conflict.detail":
    "“{name}” has changed since it was opened or last saved here, perhaps in another window or another program. If you save to it now, those changes are lost.",
  "conflict.overwrite": "Overwrite the file",
  "conflict.cancel": "Don’t save now",
  "unload.warning": "Some changes are not saved yet.",
  "recovery.deleteConfirm": "Yes, delete the presentation",
  "recovery.discardConfirm": "Choose the file and discard the changes",
  "recovery.discardNoFile": "No file was chosen. Nothing was discarded.",
  "recovery.otherDocument":
    "“{name}” is a different presentation. Nothing was discarded. Choose the file the presentation was last saved to.",
  "problems.heading": "Something was not loaded",
  "menu.label": "Actions",
  "menu.cut": "Cut",
  "paste.tooLarge":
    "There is too much on the clipboard to paste at once. Copy fewer elements and try again.",
  "paste.otherVersion":
    "This was copied from another version of Galatsa and cannot be pasted here.",
  "paste.damaged":
    "What is on the clipboard could not be pasted: it is damaged or incomplete.",
  "import.clipboardName": "Pasted image {number}",
  "import.choose": "Insert an image…",
  "import.unsupported":
    "“{name}” cannot be inserted: no part of the program reads files of its kind.",
  "present.failed": "The presentation could not start.",
  "import.failed": "“{name}” could not be inserted.",
  "import.tooLarge":
    "“{name}” was not inserted: files larger than {size} MB cannot be inserted.",
  "import.tooMany": "Only the first {count} files were inserted.",
  "paste.assetsMissing":
    "{count, plural, one {# image} other {# images}} in what was pasted could not be found in this program. They show as missing and are not saved with the presentation; insert them from their files.",
  "panels.label": "Panels",
  "nav.zoomIn": "Zoom in",
  "nav.zoomOut": "Zoom out",
  "nav.actualSize": "Actual size",
  "nav.viewAll": "Show everything",
  "nav.viewSelection": "Show the selection",
  "nav.panLeft": `Move the visible ${AREA} left`,
  "nav.panRight": `Move the visible ${AREA} right`,
  "nav.panUp": `Move the visible ${AREA} up`,
  "nav.panDown": `Move the visible ${AREA} down`,
  "toolbar.label": "Toolbar",
  "toolbar.tooltip": "{label} ({shortcut})",
  "toolbar.insertFile": "Insert an image…",
  "toolbar.insert": "Insert",
  "toolbar.insertFileMenu": "From a file…",
  "toolbar.more": "More",
  "toolbar.moreTools": "More tools like “{name}”",
  "toolbar.open": "Open a presentation file…",
  "toolbar.save": "Save as a file…",
  "toolbar.saveTo": "Save to “{name}”",
  "toolbar.saveAs": "Save as a new file…",
  "toolbar.language": "Language",
  "language.nb": "Norsk",
  "language.en": "English",
  "key.ctrl": "Ctrl",
  "key.alt": "Alt",
  "key.shift": "Shift",
  "key.meta": "Meta",
  "key.delete": "Delete",
  "key.backspace": "Backspace",
  "key.enter": "Enter",
  "key.escape": "Esc",
  "key.space": "Space",
  "key.left": "Left arrow",
  "key.right": "Right arrow",
  "key.up": "Up arrow",
  "key.down": "Down arrow",
  "open.heading": "Open another presentation?",
  "open.detail":
    "This presentation has changes that are not saved to a file. Save it as a file first if you want to be able to open it again later.",
  "open.downloaded":
    "The presentation was downloaded at {when, time, short}. If you kept the downloaded file, your work is in it.",
  "open.withoutSaving": "Open without saving",
  "open.choose": "Choose a file…",
  "open.cancel": "Cancel",
  "properties.label": "Properties",
  "properties.count": "{count} selected",
  "properties.mixed": "Mixed",
  "properties.none": "None",
  "properties.hint": "Select something on the canvas to see and change its properties.",
  "frames.rename": "Rename frame…",
  "frames.panel": "Frame name",
  "frames.name": "Name of the frame",
  "frames.save": "Save",
  "frames.cancel": "Cancel",
  "frames.close": "Close",
  "frames.none": "Select one frame to rename it.",
  // The user's settings, and the zoom controls on the canvas.
  "settings.open": "Settings",
  "settings.heading": "Settings",
  "settings.close": "Close",
  "settings.mode": "Mode",
  "settings.mode.quick": "Quick",
  "settings.mode.quick.detail":
    "The basic tools and settings: enough for most presentations.",
  "settings.mode.advanced": "Advanced",
  "settings.mode.advanced.detail":
    "Every tool and setting. What you set here stays set in quick mode; only the controls are hidden.",
  "menu.mode": "Mode",
  "mode.advanced": "Advanced mode",
  "mode.advanced.short": "Advanced",
  "mode.advanced.description":
    "Show every tool, command and setting, or only the basic ones",
  "settings.navigation": "Navigation",
  "settings.navigation.mouse": "Mouse",
  "settings.navigation.mouse.detail":
    "The wheel zooms. Drag the canvas to move it, or hold Shift and turn the wheel to move it sideways.",
  "settings.navigation.trackpad": "Trackpad",
  "settings.navigation.trackpad.detail":
    "Two fingers move the canvas, and a pinch zooms. With a mouse, the wheel moves the canvas, and Ctrl with the wheel zooms.",
  "settings.motion": "Motion",
  "settings.motion.system": "Follow the system",
  "settings.motion.reduce": "Always without motion",
  "settings.motion.allow": "Allow motion",
  "settings.motion.detail":
    "Without motion, the camera does not fly between slides: it fades from one to the next.",
  "zoom.label": "Zoom",
  "zoom.navigation": "Navigation: {choice}",
  // The side panels and the presentation menu (docs/adr/0018).
  "panels.resize": "Change the width: {name}",
  "panels.unfold": "Show the panel: {name}",
  "present.label": "Present",
  "present.menu": "More ways to present",
  "open.pickFailed": "The file chooser could not be opened.",
  "open.readFailed": "The file could not be read.",
  "properties.tooMany":
    "More than {limit} elements are selected: select fewer to see and change their properties.",
  "properties.noFields": "What is selected has no properties to change here.",

  // Empty canvas and the toolbar over the selection (F1-26).
  "canvasMenu.newFrame": "New frame here",
  "selectionBar.label": "Selection tools",
  "selectionBar.colorOf": "Colour: {field}",
  "textBar.label": "Text formatting",

  // Colours and the canvas's background (F1-27).
  "colors.label": "Colour picker: {field}",
  "colors.palette": "The presentation's colours",
  "colors.paletteColor": "Palette colour {number}",
  "colors.editPalette": "Change the palette",
  "colors.editPalette.hint":
    "Choose a colour in the palette and change it with the colour field below. What has that colour already does not change.",
  "colors.editPalette.done": "Done",
  "colors.shade": "Saturation and brightness",
  "colors.shade.value": "saturation {saturation} %, brightness {value} %",
  "colors.hue": "Hue",
  "colors.transparency": "Transparency",
  "colors.hex": "Colour code",
  "colors.none": "None",
  "colors.kind": "Fill",
  "colors.kind.solid": "One colour",
  "colors.kind.linear": "Straight gradient",
  "colors.kind.radial": "Round gradient",
  "colors.from": "From",
  "colors.to": "To",
  "colors.from.radial": "Centre",
  "colors.to.radial": "Edge",
  "colors.angle": "Angle",
  "colors.angle.unit": "degrees",
  "colors.mixed": "Different colours",
  "colors.linear": "straight gradient from {from} to {to}, {angle} degrees",
  "colors.radial": "round gradient from {from} in the centre to {to} at the edge",
  "colors.close": "Close",
  "palette.set": "Change a colour in the palette",
  "palette.set.step": "palette change",
  "background.change": "Change the background…",
  "background.change.description": "Change the canvas's background",
  guides: "Guides",
  "guides.description":
    "Show guides and snap to other elements while moving, resizing or drawing. Hold Ctrl (Cmd on a Mac) while dragging to turn them off for a moment.",
  "background.set": "Change the background",
  "background.set.step": "background change",
  "background.heading": "Background",
  "background.fill": "The canvas's background",
  "background.fill.detail":
    "Fills the whole screen behind everything else, however far you zoom in or out, in the presentation too. With None, it is white.",
  "background.images": "Background images",
  "background.images.detail":
    "Images used as a background zoom and move with the canvas, but cannot be selected there. Right-click an image and choose “Use as background” to add one.",
  "background.images.none": "No image is used as a background.",
  "background.image.onCanvas": "On the canvas",
  "background.image.inFrame": "In the frame “{name}”",
  "background.image.unnamed": "Image {number}",
  "background.detach": "Detach from the background",
  "background.detach.step": "detaching from the background",
  "background.delete": "Delete",
  "background.choose": "Choose an image…",
  "background.add": "Add a background image",
  "background.add.step": "new background image",
  "background.add.notImage":
    "“{name}” is not an image, so it was not used as a background.",
  "background.close": "Close",
  "background.lockedFrame":
    "That cannot be done: the frame “{name}” is locked. Unlock it first (right-click the frame and choose “Unlock”).",
  "background.refused": "That could not be done.",
  // Panels of fields (docs/adr/0023)
  "panel.close": "Close",
  "properties.unknown": "Another value",

  // Frame styles: the heading of a frame's properties.
  "properties.frame": "Frame",

  // The editor shell (docs/adr/0026): the command search, unlocking
  // everything, and the fields for position, size and rotation.
  "search.open": "Search for a command",
  "search.open.description": "Find a command by typing part of its name",
  "search.label": "Command search",
  "search.placeholder": "Type part of a command’s name",
  "search.none": "No command has a name like that.",
  "search.tool": "Tool",
  "search.unavailable": "Not available now",
  "shell.save": "Save",
  "shell.save.description": "Save to the presentation’s file, or choose one",
  "shell.unlockAll": "Unlock everything",
  "shell.unlockAll.description": "Unlock every locked element in the presentation",
  "placement.set": "Change position or size",
  "placement.heading": "Position and size",
  "placement.x": "X",
  "placement.y": "Y",
  "placement.w": "Width",
  "placement.h": "Height",
  "placement.rotation": "Rotation",
  "placement.degrees": "°",
  "placement.locked": "Locked: unlock it to change the position or size.",

  // Names of more keys, for the quick guide.
  "key.pageUp": "Page Up",
  "key.pageDown": "Page Down",
  "key.home": "Home",
  "key.end": "End",

  // The quick guide (docs/adr/0029). Placeholders in {} are keys, which the
  // program fills in from its keyboard map, or names of buttons and settings.
  "guide.open": "Quick guide",
  "guide.open.description":
    "Read about the canvas, paths and presenting in a few minutes",
  "guide.heading": "Quick guide",
  "guide.intro":
    "Galatsa is a canvas without edges. You put your content wherever you like, and make a path of slides. When you present, the camera flies from slide to slide along the path.",
  "guide.close": "Close",
  "guide.canvas": "The canvas",
  "guide.canvas.navigation.mouse":
    "Navigation is set to “{choice}”. If you use a trackpad, choose “{other}” in {settings} or with the button at the lower right of the canvas.",
  "guide.canvas.navigation.trackpad":
    "Navigation is set to “{choice}”. If you use a mouse, choose “{other}” in {settings} or with the button at the lower right of the canvas.",
  "guide.canvas.pan.mouse":
    "Move the canvas: drag an empty place, or hold {space} and drag.",
  "guide.canvas.zoom.mouse":
    "Zoom: turn the wheel. Hold {shift} and turn the wheel to move the canvas sideways.",
  "guide.canvas.pan.trackpad":
    "Move the canvas: drag with two fingers on the trackpad, or drag an empty place.",
  "guide.canvas.zoom.trackpad":
    "Zoom: pinch with two fingers, or hold {mod} and drag with two fingers.",
  "guide.canvas.zoomKeys":
    "With the keys: {zoomIn} zooms in, {zoomOut} zooms out, and {viewAll} shows everything.",
  "guide.canvas.select":
    "Click something to select it. Hold {shift} and drag across several elements to select them all.",
  "guide.canvas.text":
    "Text: choose Text ({tool}) and click where the text should go, or drag to draw a text box. You can also double-click an empty place. While you type, a toolbar stands over the text, where you choose the style, the font, the size and the colour. A box you have drawn keeps its height and grows downwards when the text needs more room. Click outside when you are done.",
  "guide.canvas.shapes":
    "Shapes: choose a shape in the toolbar, and drag on the canvas to draw it.",
  "guide.canvas.images":
    "Images: press “Insert an image” in the toolbar, drag the file onto the canvas, or paste with {paste}.",
  "guide.canvas.frames":
    "Frames hold content together. Choose Frame ({tool}) and drag around what it should hold. You can also right-click something you have selected and choose “Put a frame around”.",
  "guide.canvas.undo": "Undo with {undo}, and redo with {redo}.",
  "guide.canvas.search": "Find a command with {search}: type part of its name.",
  "guide.paths": "Paths",
  "guide.paths.what": `A path is the slides in the order they are shown when you present. A slide shows part of the canvas: a frame, an element or an ${AREA}.`,
  "guide.paths.fromView": `Make a slide of what you see: press “Slide from the visible ${AREA}” at the bottom of the path panel, or right-click an empty place and choose “Add the visible ${AREA} to the path”.`,
  "guide.paths.fromSelection":
    "Make slides of frames and elements: select them, and press “Add to the path” on the toolbar over the selection.",
  "guide.paths.editPath":
    "Or choose Edit path ({tool}), and click frames and elements in the order they should be shown. Press “Done” at the end.",
  "guide.paths.panel":
    "The path panel on the left shows the slides of the path. {toggle} shows and hides it.",
  "guide.paths.order":
    "Change the order: drag a slide up or down in the path panel. With the keyboard: go to the slide with Tab and the arrow keys, and press {up} or {down}.",
  "guide.paths.slide":
    "Choose a slide in the path panel to change its name, its notes and the speed into it. They are in the properties panel on the right.",
  "guide.present": "Presenting",
  "guide.present.start":
    "Start with “{present}” at the top right, or {start}. {fromHere} starts from the slide chosen in the path panel.",
  "guide.present.notes":
    "To see your notes while you present, choose “Present with the notes window” in the menu next to “{present}”.",
  "guide.present.next": "Next: {next}, or a click of the mouse. Previous: {previous}.",
  "guide.present.roam":
    "You can leave the path at any time: drag, zoom or scroll to show something else. The path waits where you were.",
  "guide.present.back":
    "{back} goes back to the slide you were on. “Next” goes on from there.",
  "guide.present.overview":
    "{overview} shows everything on the canvas. Press it again to come back.",
  "guide.present.exit":
    "End with {exit}. In full screen, the first press leaves full screen, and the next one ends the presentation.",
  // Between keys that do the same thing: "A, B or C".
  "guide.share": "Taking it along and sharing it",
  "guide.share.html":
    "{export} gives the presentation as one HTML file. It plays in any browser, without Galatsa and without a network.",
  "guide.share.formats":
    "There are also PDF, pictures (PNG and JPG) and SVG drawings of one slide, a whole path, what is selected, or the whole canvas.",
  "guide.share.copy":
    "A copy to share makes the image files smaller, so the file is easier to send.",
  "guide.share.file":
    "{save} saves the presentation as a .galatsa file, which can be opened again here or on another machine.",
  "guide.library": "My presentations",
  "guide.library.start":
    "{library} shows every presentation stored here, with a search, folders and tags.",
  "guide.library.templates":
    "{templateSave} makes a template of a presentation. Under {templates} you make a new presentation from it.",
  "guide.library.versions":
    "Galatsa keeps earlier versions while you work. In {versions} you can look at one, open it as a copy, or restore it.",
  "guide.library.reusables":
    "In {reusables} you keep elements and frames you use often, and drag them into any presentation. There you can also take from another presentation.",
  "guide.app": "The app",
  "guide.app.what":
    "The desktop app for Linux, Windows and macOS keeps presentations as files and in a library folder, and opens a .galatsa file with a double click.",
  "guide.app.screens":
    "With two screens, the presentation goes to the other screen by itself when you press {present}, and the notes open on the screen you sit at. Under {screen} in the notes you change screens.",
  "guide.app.screenName": "The audience's screen",
  "guide.app.portable":
    "The portable edition can be on a memory stick. It keeps the presentations in the folder beside the program, and leaves nothing behind on the machine.",
  "guide.and": ", ",
  "guide.or": " or ",
  "guide.offer.label": "Tip",
  "guide.offer":
    "New to Galatsa? Read a quick guide to the canvas, paths and presenting.",
  "guide.offer.open": "Read the guide",
  "guide.offer.dismiss": "Don’t show again",
  "export.open": "Export …",
  "export.open.description":
    "Save the presentation, or a part of it, in another file format",
  "export.menu": "Export",
  "export.heading": "Export",
  "export.format": "Format",
  "export.what": "What to export",
  "export.scope.stop": "One slide",
  "export.scope.route": "Every slide of a path",
  "export.scope.selection": "What is selected",
  "export.scope.canvas": "The whole canvas",
  "export.route": "Path",
  "export.route.untitled": "Path {n}",
  "export.slide": "Slide",
  "export.slide.untitled": "{number}",
  "export.slide.named": "{number}. {name}",
  "export.options": "Options of the format",
  "export.fileName": "File name",
  "export.start": "Export",
  "export.cancel": "Cancel",
  "export.close": "Close",
  "export.running": "Exporting …",
  "export.progress": "How far the export has come",
  "export.ready": "The file “{name}” is ready ({size}).",
  "export.ready.save": "Choose where to save it.",
  "export.save": "Save …",
  "export.back": "Back",
  "export.saving": "Saving …",
  "export.saved": "Exported to “{name}”.",
  "export.failed": "The export failed. No file was saved.",
  "export.gone": "What was to be exported is no longer there. Choose again.",
  "export.saveFailed": "The file “{name}” could not be saved.",
  "export.empty": "The export made no file.",
  "export.none": "No format can export in this mode.",
  "export.unavailable.slides":
    "The presentation has no slides in a path yet. Add a slide in the path panel first.",
  "export.unavailable": "This format has nothing to export yet.",
  "export.name.slide": "{title} – slide {number}",
  "export.name.slideNamed": "{title} – {number} {name}",
  "export.name.route": "{title} – {name}",
  "export.size.bytes": "{size} bytes",
  "export.size.kb": "{size} kB",
  "export.size.mb": "{size} MB",
  "export.ready.files": "The {count} files of “{name}” are ready ({size}).",
  "export.ready.saveFiles": "Choose where to save them.",
  "export.savedFolder": "Exported {count} files to the folder “{name}”.",
  "export.fileType.zip": "ZIP file",
  "export.zipTooLarge":
    "The files are too large together for a ZIP file (4 GB at most). Export fewer or smaller pictures.",
  "search.exporter": "Export",
  "library.open": "My presentations",
  "library.heading": "My presentations",
  "library.new": "New presentation",
  "library.openFile": "Open a presentation file…",
  "library.search": "Search by name",
  "library.searchNone": "No presentation matches “{query}”.",
  "library.empty": "There are no stored presentations yet.",
  "library.loading": "Loading the presentations…",
  "library.listFailed": "The stored presentations could not be read.",
  "library.changed": "Changed {when, date, medium} at {when, time, short}",
  "library.file.none": "Only in the browser – not saved as a file",
  "library.file.saved": "Saved to “{name}”",
  "library.file.unsaved": "Has changes not saved to “{name}”",
  "library.file.downloaded":
    "Downloaded as “{name}” {when, date, medium} – not saved as a file",
  "library.openElsewhere": "Open in another tab",
  "library.openPresentation": "Open “{name}”",
  "library.noThumbnail": "No picture yet",
  "library.rename": "Rename",
  "library.renameLabel": "New name for “{name}”",
  "library.renameSave": "Save the name",
  "library.renameCancel": "Cancel",
  "library.renameFailed": "“{name}” could not be renamed.",
  "library.duplicate": "Duplicate",
  "library.copyTitle": "{name} (copy)",
  "library.templates": "Templates",
  "library.templateNew": "New presentation from it",
  "library.templateEdit": "Edit the template “{name}”",
  "library.templateEditShort": "Edit",
  "library.templateSave": "Save as a template",
  "library.templateSaved": "“{name}” is saved as a template. It is under Templates.",
  "library.templateFailed": "“{name}” could not be saved as a template.",
  "library.templateNewFailed": "A new presentation could not be made from “{name}”.",
  "library.filters": "Show",
  "library.folder": "Folder",
  "library.folderAll": "All",
  "library.folderNone": "No folder",
  "library.tags": "Tags",
  "library.tagsLabel": "Tags (separated by commas)",
  "library.file": "Folder and tags …",
  "library.fileSave": "Save",
  "library.fileFailed": "The folder and tags of “{name}” could not be saved.",
  "library.duplicateFailed": "“{name}” could not be duplicated.",
  "library.delete": "Delete",
  "library.deleteOpen": "“{name}” is open in another tab. Close it there first.",
  "library.deleteHeading": "Delete “{name}”?",
  "library.deleteDetail":
    "The presentation is deleted from the browser, and it is not saved as a file anywhere. This cannot be undone.",
  "library.deleteDetailFile":
    "The presentation is deleted from the browser. This cannot be undone. The file “{file}” on your computer is not touched.",
  "library.deleteDetailUnsaved":
    "The presentation is deleted from the browser, with the changes that are not saved to “{file}”. This cannot be undone. The file itself is not touched.",
  "library.deleteConfirm": "Delete",
  "library.deleteCancel": "Cancel",
  "library.deleteFailed": "“{name}” was not deleted.",
  "library.openFailed": "“{name}” could not be opened.",
  "library.recent": "Recently opened files",
  "library.recentAt": "Opened or saved {when, date, medium}",
  "library.recentRemove": "Remove “{name}” from the list",
  "library.persist.ask":
    "The browser may delete the presentations stored here if it runs short of space. Save the ones that matter as files, or ask the browser to keep them.",
  "library.persist.button": "Ask the browser to keep them",
  "library.persist.refused":
    "The browser did not promise to keep them. Save the presentations that matter as files.",
  "library.persist.granted":
    "The browser has promised to keep the presentations stored here.",
  "reusables.open": "Reusables …",
  "reusables.open.description":
    "Elements and frames you use often, to drag into any presentation",
  "reusables.title": "Reusables",
  "reusables.explain":
    "Select elements or frames and keep them here. Drag a reusable onto the canvas, or insert it. Its image files come with it.",
  "reusables.name": "Name",
  "reusables.keep": "Keep the selection",
  "reusables.kept": "“{name}” has been kept.",
  "reusables.keepFailed": "The selection could not be kept.",
  "reusables.unnamed": "Untitled",
  "reusables.loading": "Getting the reusables …",
  "reusables.empty": "No reusables yet.",
  "reusables.drag": "Drag onto the canvas",
  "reusables.insert": "Insert",
  "reusables.insertFailed": "The reusable could not be inserted.",
  "reusables.rename": "Rename",
  "reusables.renameLabel": "New name for “{name}”",
  "reusables.renameSave": "Save",
  "reusables.delete": "Delete",
  "reusables.deleteFailed": "The reusable could not be deleted.",
  "reusables.close": "Close",
  "takeFrom.open": "Take from another presentation …",
  "takeFrom.open.description":
    "Copy frames and elements from another presentation without opening it",
  "takeFrom.title": "Take from another presentation",
  "takeFrom.choose": "Choose the presentation to take from.",
  "takeFrom.loading": "Getting the presentations …",
  "takeFrom.none": "There are no other presentations here.",
  "takeFrom.from": "From “{name}”.",
  "takeFrom.another": "Choose another",
  "takeFrom.empty": "The presentation is empty.",
  "takeFrom.unreadable": "The presentation could not be read.",
  "takeFrom.failed": "What was chosen could not be inserted.",
  "takeFrom.insert":
    "{count, plural, =0 {Insert} one {Insert # part} other {Insert # parts}}",
  "takeFrom.cancel": "Cancel",
  "versions.open": "Version history …",
  "versions.open.description":
    "Earlier versions of the presentation: look at one, open it as a copy, or restore it",
  "versions.title": "Version history",
  "versions.explain":
    "Galatsa keeps a version of the presentation about every ten minutes while you work, and when you close it. Older versions are thinned out. Versions you give a name always stay. The versions are kept beside the presentation here, not in the file you share.",
  "versions.name.label": "Keep the presentation as it is now, with a name",
  "versions.name.placeholder": "For example “Before the meeting”",
  "versions.save": "Keep this version",
  "versions.saved": "The version “{name}” has been kept.",
  "versions.loading": "Getting the versions …",
  "versions.empty": "There are no earlier versions yet.",
  "versions.kind.auto": "Kept automatically",
  "versions.kind.restore": "As it was before the version of {when} was restored",
  "versions.kind.restoreUnknown": "As it was before a restore",
  "versions.show": "Show",
  "versions.copy": "Open as a copy",
  "versions.copy.title": "{title} (version of {when})",
  "versions.copy.failed": "The copy could not be made.",
  "versions.unreadable": "This version could not be read. It may be damaged.",
  "versions.restore": "Restore …",
  "versions.restore.explain":
    "The presentation becomes what it was {when}. Galatsa keeps the presentation as it is now first, and you can undo.",
  "versions.restore.confirm": "Restore",
  "versions.restore.cancel": "Cancel",
  "versions.restored":
    "The presentation is what it was {when}. The version from just before is at the top of the list.",
  "versions.failed": "That did not work. The presentation has not been changed.",
  "versions.close": "Close",
  "assets.open": "Image files in the presentation …",
  "assets.open.description":
    "See what takes room in the file, and tidy away what is not used",
  "assets.title": "Image files in the presentation",
  "assets.empty": "The presentation has no image files.",
  "assets.total": "{count, plural, one {# file} other {# files}}, {size} in all.",
  "assets.column.name": "File",
  "assets.column.size": "Size",
  "assets.column.pixels": "Pixels",
  "assets.column.used": "Shown by",
  "assets.used": "{count, plural, =0 {not used} one {# element} other {# elements}}",
  "assets.unnamed": "Without a name",
  "assets.tidy": "Tidy up …",
  "assets.tidy.explain":
    "Tidying up removes deleted content and the image files nothing uses, for good. It cannot be undone, and undo forgets what came before.",
  "assets.tidy.confirm": "Tidy up",
  "assets.tidy.cancel": "Cancel",
  "assets.tidy.done":
    "{assets, plural, =0 {No image files} one {# image file} other {# image files}} and {elements, plural, =0 {no deleted elements} one {# deleted element} other {# deleted elements}} were removed.",
  "assets.close": "Close",
};
