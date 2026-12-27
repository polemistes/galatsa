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
  "status.savingFileProgress": "Saving as a file… {percent}%",
  "action.cancelSave": "Cancel saving",
  "status.openingFile": "Opening “{name}”… {percent}%",
  "action.cancelOpen": "Cancel opening",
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
  "menu.copy": "Copy",
  "menu.paste": "Paste",
  "paste.tooLarge":
    "There is too much on the clipboard to paste at once. Copy fewer elements and try again.",
  "paste.otherVersion":
    "This was copied from another version of Galatsa and cannot be pasted here.",
  "paste.damaged":
    "What is on the clipboard could not be pasted: it is damaged or incomplete.",
  "import.clipboardName": "Pasted image {number}",
  "import.choose": "Insert from a file…",
  "import.unsupported":
    "“{name}” cannot be inserted: no part of the program reads files of its kind.",
  "present.failed": "The presentation could not start.",
  "import.failed": "“{name}” could not be inserted.",
  "import.outOfMemory":
    "“{name}” was not inserted: the computer does not have enough memory to read the whole file. Close other programs and try again.",
  "import.storeFull":
    "“{name}” was inserted, but the storage is full, so Galatsa cannot keep it automatically. Save the presentation as a file, and free some space.",
  "import.tooMany": "Only the first {count} files were inserted.",
  "import.workFailed": "That could not be done.",
  "import.running": "Working…",
  "import.progress": "How far the insert has come",
  "import.cancel": "Cancel",
  "import.report.heading": "What was not kept",
  "import.report.intro":
    "This was left out, or made into something like it, when the file was inserted:",
  "import.report.count": "({count} times)",
  "import.report.close": "Close",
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
  "toolbar.insertFile": "Insert from a file…",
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
  "key.tab": "Tab",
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
  "settings.maps": "Map data",
  "settings.maps.detail":
    "Galatsa fetches the finest map data when a map needs it, and keeps it. To make maps of any place without a network, you can fetch all of it now: {all} MB.",
  "settings.maps.here": "{here} MB of it are here already.",
  "settings.maps.all":
    "All map data is on this machine ({all} MB). You can make maps of any place without a network.",
  "settings.maps.keep": "Keep all map data on this machine",
  "settings.maps.progress": "How much of the map data has come",
  "settings.maps.cancel": "Cancel",
  "settings.maps.remove": "Remove",
  "settings.maps.remove.detail":
    "The maps in your presentations stay as they are. The data is fetched again when a map needs it.",
  "settings.maps.network":
    "Not all of it was fetched, since the network did not answer. Galatsa goes on when it works again.",
  "settings.maps.room":
    "Not all of it was fetched, since the browser has no room for more.",
  "settings.fetched": "Fetched from {name}",
  "settings.fetched.detail":
    "{size} MB fetched for maps are on this machine, so that they need not be downloaded again when you change the maps. The maps in your presentations stay as they are if you remove it.",
  "settings.fetched.remove": "Remove",
  "about.heading": "About Galatsa",
  "about.version": "Version {version}.",
  "about.license": "Galatsa is free software under GPL-3.0-or-later. Its source is here:",
  "about.maps": "Map data",
  "about.maps.detail":
    "Thanks to those who have made this data and given it freely to everyone. The borders of disputed areas, and some of the names, are put together by us.",
  "about.fonts": "Fonts",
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
  "colors.kind.pattern": "Pattern",
  "colors.from.pattern": "Colour",
  "colors.to.pattern": "Background",
  "colors.pattern": "Pattern",
  "colors.pattern.stripes": "Stripes",
  "colors.pattern.dots": "Dots",
  "colors.pattern.grid": "Grid",
  "colors.pattern.hatch": "Hatching",
  "colors.pattern.scale": "Spacing",
  "colors.pattern.noBackground": "No background",
  "colors.pattern.value": "{pattern} in {color} over {background}",
  "colors.follows": "Follows palette colour {number}",
  "colors.detach": "Detach from the palette",
  "colors.followed": "palette colour {number} ({color})",
  "palette.set": "Change a colour in the palette",
  "palette.set.step": "palette change",
  "background.change": "Change the background…",
  "background.change.description": "Change the canvas's background",
  guides: "Guides",
  "guides.description":
    "Show guides and snap to other elements while moving, resizing or drawing. Hold Ctrl (Cmd on a Mac) while dragging to turn them off for a moment.",
  rulers: "Rulers",
  "rulers.description":
    "Show rulers along the edge of the canvas, measuring the frame you are looking at. Drag from a ruler to make a guide that elements snap to, and drag it back to remove it.",
  grid: "Grid",
  "grid.description":
    "Show a grid that elements snap to. Its squares get smaller as you zoom in.",
  "guide.horizontal": "New horizontal guide",
  "guide.vertical": "New vertical guide",
  "guide.add.step": "new guide",
  "guide.move": "Move the guide",
  "guide.move.step": "guide move",
  "guide.remove": "Remove the guide",
  "guide.remove.step": "guide removal",
  "guides.clear": "Remove the guides here",
  "guides.clear.description":
    "Remove the guides dragged out of the rulers, in the frame or on the canvas",
  "guides.clear.step": "guides removal",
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
  "guide.open.description": "Read about the canvas, paths, presenting and the tools",
  "guide.heading": "Quick guide",
  "guide.intro":
    "Galatsa is a canvas without edges. You put your content wherever you like, and make a path of slides. When you present, the camera flies from slide to slide along the path. The first three parts are the basics. The rest tells of the tools, and can be read when you need them.",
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
    "Text: choose Text ({tool}) and click where the text should go, or drag to draw a text box. You can also double-click an empty place. While you type, a toolbar stands over the text, where you choose the style, the font, the size and the colour. The size is for the characters you have selected, or for what you type next from the caret. A box you have drawn keeps its height and grows downwards when the text needs more room. Click outside when you are done.",
  "guide.canvas.shapes":
    "Shapes: choose a shape in the toolbar, and drag on the canvas to draw it.",
  "guide.canvas.images":
    "Images: choose “{fromFile}” in the menu “{insert}”, drag the file onto the canvas, or paste with {paste}.",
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
  // The parts on the tools (F3-20). Names in {} are buttons and menus, as
  // the interface names them; the rest are keys.
  "guide.contents": "Contents",
  "guide.advanced": "Quick and advanced mode",
  "guide.advanced.what":
    "Galatsa has two modes. Quick mode shows the basic tools, which is enough for most presentations. Advanced mode shows every tool and setting.",
  "guide.advanced.switch":
    "Change the mode with the button “{advanced}” beside the button for {settings} in the toolbar. You can also choose it in {settings}, or search for it in the command search. Galatsa remembers your choice.",
  "guide.advanced.keep":
    "What you set in advanced mode stays when you go back to quick mode. Only the buttons are hidden.",
  "guide.advanced.insert":
    "What you insert less often, such as tables, charts and files, is in the menu “{insert}” in the toolbar.",
  "guide.advanced.more":
    "When the window is narrow, what does not fit goes into the menu “{more}” at the end of the toolbar.",
  "guide.advanced.panel":
    "In advanced mode you can fold the parts of the properties panel. Click a heading to fold it or open it again.",
  "guide.advanced.transparency":
    "In advanced mode the colour picker has a slider for transparency.",
  "guide.tables": "Tables and charts",
  "guide.tables.insert":
    "Table: choose “{table}” in the menu “{insert}”, and drag a box on the canvas. You get a table of three rows and three columns.",
  "guide.tables.type":
    "Double-click a cell and type. {tab} goes to the next cell. In the last cell, {tab} makes a new row.",
  "guide.tables.rows":
    "Right-click a cell to insert or delete rows and columns. Turn on “{headerRow}” in the properties panel.",
  "guide.tables.paste":
    "Copy cells in a spreadsheet, and paste them into a cell: the table grows as needed. Pasted on an empty place, they become a new table. A CSV file becomes a table too when you insert it.",
  "guide.tables.merge":
    "In advanced mode you can merge cells: drag over the cells, right-click and choose “{merge}”. “{split}” splits them again.",
  "guide.tables.chart":
    "Chart: choose “{chart}” in the menu “{insert}”, and drag a box. Under “{kind}” in the properties panel you choose bars, lines or a pie.",
  "guide.tables.sheet":
    "Type the numbers in the “{sheet}” under the properties panel. There you can also paste numbers from a spreadsheet, or choose “{csv}”.",
  "guide.tables.fromTable":
    "If you have a table of numbers, right-click it and choose “{fromTable}”. The chart gets a copy of the numbers, and does not change when the table changes.",
  "guide.drawing": "Images, shapes and drawing",
  "guide.drawing.adjust":
    "Select an image to change its brightness, contrast and colours, or to give it a mask, such as a circle. You do it in the properties panel. Quick mode has black and white and the round masks, advanced mode everything. “{reset}” puts it all back. The file itself is never changed.",
  "guide.drawing.crop": `“{crop}” ({tool}) chooses which part of the image is shown. Hold {shift} to keep the width and height in proportion, and drag the image to move it under the ${AREA}.`,
  "guide.drawing.shapes":
    "In advanced mode the shapes are gathered behind one button, which shows the one you used last. The arrow beside it shows every shape, also the block arrow, star, polygon, parallelogram, cross and cloud.",
  "guide.drawing.pen":
    "Free shapes (advanced mode): choose “{pen}” ({tool}). Click for a corner, and drag for a curve. Click the first point to close the shape.",
  "guide.drawing.points":
    "With “{points}” ({tool}) you move the points of a shape. Click an edge to add a point. You can also double-click a free shape. Used on another shape, the tool first turns it into a free shape.",
  "guide.drawing.connect":
    "Lines and arrows can be fastened to elements: let go of the end on an element, and the line follows when the element is moved. Hold {mod} as you let go if the end should not be fastened.",
  "guide.drawing.elbow":
    "The “{elbow}” ({tool}) in advanced mode goes at right angles between two elements.",
  "guide.drawing.sweep":
    "The “{sweep}” ({tool}) is narrow behind and wide in front. Drag from start to end, holding {alt} to bend it the other way. The handle in the middle of the arrow bends it more or less afterwards.",
  "guide.drawing.front":
    "The “{front}” ({tool}) in advanced mode is a line with triangles or half circles on one side. Drag for a straight line, or click for each point and press {enter} at the end. “{side}” in the properties panel moves the teeth to the other side.",
  "guide.drawing.freehand":
    "Draw by hand with “{pen}” ({penKey}), “{highlighter}” ({highlighterKey}) and “{eraser}” ({eraserKey}). They are behind one button in the toolbar. Choose the colour and width in the panel “{panel}” on the right. The eraser removes whole strokes.",
  "guide.drawing.pressure":
    "With a pen on a tablet the line gets wider as you press harder. A finger then moves the canvas instead of drawing.",
  // Maps. {…} are buttons, choices and layers as the map's panel names them.
  "guide.maps": "Maps",
  "guide.maps.insert":
    "Choose “{map}” in the menu “{insert}”. Type a country, a town, a sea or mountains, and press {enter}. The map comes in the middle of the canvas. To choose where it goes, first drag on the canvas where the map is to be, find the place, and press “{done}”.",
  "guide.maps.view":
    "To show something else on the map, select it and press “{changeView}” in the panel at the right. Search for a place, or drag the map to move it and scroll to zoom. Small places are not in the search: search for something near, and zoom in. Press “{done}” at the end. What you have put on the map goes along to its right place.",
  "guide.maps.look":
    "Under “{theme}” you choose between four looks. Under “{layers}” you turn forest, rivers, roads, borders and more on and off, and change their colours. “{relief}” and “{heights}” show the mountains.",
  "guide.maps.colour":
    "Click a country on the map, and choose a colour in the panel. Hold {shift} to choose more countries. Tick “{byCountry}” under “{layers}” to give all of the countries colours.",
  "guide.maps.disputed":
    "Some borders are disputed. The map follows those the UN recognizes, until you choose something else under “{borders}”. The choice is there when the map shows a disputed territory. Click the territory to see who holds it and who claims it, and to change only that one.",
  "guide.maps.names":
    "Click a name on the map to move it, write it in another way or hide it. Under “{names}” you choose what is to have names, how many towns are shown, and the language.",
  "guide.mapPlaces": "Places and territories on the map",
  "guide.mapPlaces.place":
    "Press “{addPlace}” in the map’s panel. Look up a town, and it is put where it is. Or click the map where the place is, type its name, and click outside when you are done.",
  "guide.mapPlaces.symbol":
    "A new place gets a dot. In the list beside the search you choose another symbol, such as a battle, a fortress or a harbour. With “{file}” at the end of the list you use an image of your own. You can change the symbol afterwards too, in the properties panel.",
  "guide.mapPlaces.size":
    "Select the place and drag the handle by the symbol to make it larger. Symbols and names also become larger on the screen when the camera flies closer. If you do not want that, select the place and tick “{holds}” in the properties panel in advanced mode.",
  "guide.mapPlaces.territory":
    "Click a country on the map, and hold {shift} and click others if you like. Press “{makeArea}”. You get one territory on top of the map, with no borders inside. Select it to give it a colour or to use “{writeName}”. To make it of provinces, turn on “{provinces}” under “{layers}” in advanced mode first.",
  "guide.mapPlaces.draw":
    "With “{drawArea}” you draw one yourself. Click for each corner, and click the first point when you are done.",
  "guide.mapPlaces.follow":
    "Put two points on the same border, coast or river, and what you draw follows the line between them. This goes for the lines that are shown on the map, and for the larger roads on a map with details. {tab} gives another way or a straight line. Hold {mod} to put a point anywhere. Untick “{follow}” over the canvas if you only want straight lines.",
  "guide.campaign": "A campaign on the map, step by step",
  "guide.campaign.map":
    "Insert the map, with room for all that is to happen. Turn off roads, towns and today’s borders if they are in the way.",
  "guide.campaign.battles":
    "Insert the places with “{addPlace}”, with the symbol “{battle}” where there was a battle. Press {enter} after the name to write the date on the line below.",
  "guide.campaign.arrows":
    "Draw the movements with the “{sweep}” ({tool}): drag from one place to another. The arrow is fastened to the places, and goes along when you move them. Drag the handle in the middle of the arrow to bend it. Where the arrow lies over the symbol, click the name to select the place.",
  "guide.campaign.front":
    "Draw a front with the “{front}” ({tool}) in advanced mode. Click where it went, along a border or a river for example, and press {enter} at the end.",
  "guide.campaign.area":
    "Show who held what with territories: “{makeArea}” or “{drawArea}”.",
  "guide.campaign.slide":
    "Select the map, and press “{addToPath}” in the toolbar over it. The map is now a slide in the path.",
  "guide.campaign.steps":
    "Click what is to come first, hold {shift}, and click the rest in order. Press “{oneAtATime}” in the toolbar over what you have selected. When you present, one thing appears for each press of “next”. Their order is under the slide in the path panel, where you can drag them up and down.",
  "guide.campaign.closer":
    "To take the camera closer to a place on the map, zoom in there and press “{fromView}” at the bottom of the path panel.",
  "guide.mapData": "Map files, details and sources",
  "guide.mapData.files":
    "Old borders do not come with Galatsa, but you can get them in a map file. Drag the file onto the map, or choose “{fromFile}” in the menu “{insert}”. Choose the year and what is to come, and press “{insertButton}”. The borders become territories, which you can give other colours and use “{oneAtATime}” on.",
  "guide.mapData.where":
    "{cliopatria} has states and empires from 3400 BCE to 2024 in one file. {basemaps} has a file for each of many years, such as “world_1914.geojson”. Click the file on the web page, and press the button “Download raw file”. You need not unpack a zip file. Old borders are uncertain, so compare them with other sources.",
  "guide.mapData.terms":
    "Read the terms where you get the file. Write who made it in the field “{credit}” when you insert it, and it stands on the map. Cliopatria requires it. For historical-basemaps it is unclear what the terms mean for maps you show to others.",
  "guide.mapData.tracks":
    "You can also insert a trip from a sports watch (GPX), places and lines from Google Earth (KML or KMZ), and a Shapefile in a zip file. If Galatsa says that the places are not given in degrees, the file is often in UTM. It must then be saved again in a map program, with longitudes and latitudes (WGS 84).",
  "guide.mapData.details":
    "When the map shows a town, a valley or another place less than about 290 km across, you can press “{details}” in the map’s panel. Tick what you want: roads, water, forest, built-up land and place names from OpenStreetMap, and finer heights, so that the mountains are sharp. Press “{start}”.",
  "guide.mapData.heights":
    "When the map shows more than that, the button is called “{fetch}”. You need it when the map shows less than about 400 km, since the mountains are blurred then.",
  "guide.mapData.fetched":
    "Nothing is fetched before you press “{start}”. The details come from the service OpenFreeMap, and the heights from Mapterhorn. They get to see what part of the world the map shows, and the network address of your machine. Afterwards all of it is part of the map, so those who see the presentation need no network. When the map shows another part of the world, open “{again}” in the panel and get them again.",
  "guide.mapData.borders":
    "You choose borders and colour countries on a map with details as on other maps. The borders are from OpenStreetMap, in disputed territories as they were there on 1 November 2026. When we do not have exact enough lines for a territory, the panel says so. “{makeArea}” gives you only the part of the country that the map shows.",
  "guide.mapData.notes":
    "Turn on “{scale}” and “{credit}” under “{layers}” to have them in a corner of the map. If you have fetched details or finer heights, their source comes on the map by itself. Leave it there when others see the map: the licence of OpenStreetMap asks for it.",
  "guide.mapData.data":
    "Borders, towns and roads are from {naturalEarth}, as they were in the spring of 2022. The data is free for everyone to use. The other sources are in “{about}” under {settings}.",
  "guide.mapData.offline":
    "Maps you have made never need a network. You can make maps without one too. If you use Galatsa in the browser, the finest map data is fetched the first time a map needs it. To have all of it ready beforehand, choose “{keep}” under {settings}.",
  // An example, under the part of the guide it belongs to: a picture, this and a button.
  "guide.example":
    "{title}. {about} The example opens as a presentation of its own. The one you have open now stays in My presentations.",
  "guide.text": "Text, fonts and colours",
  "guide.text.styles":
    "Text styles: select a text and press “{editStyle}” in the properties panel. This opens “{panel}”. Change a style there, and every text that uses it changes.",
  "guide.text.newStyle":
    "In advanced mode you can make styles of your own there with “{newStyle}”, and name them.",
  "guide.text.paragraphs":
    "Each paragraph can have a style of its own. Put the caret in the paragraph, and choose the style in the toolbar over the text.",
  "guide.text.format":
    "While you type, {underline} underlines. Right-click the text for the style, bold, italic, underline, lists and link.",
  "guide.text.links":
    "Links: select some words while you type, and press {link}. Write a web address, or choose a slide of the presentation. When you present, a click on the link goes there.",
  "guide.text.linkElements":
    "A shape or an image can be a link too: right-click it and choose “{linkMenu}”.",
  "guide.text.fonts":
    "Fonts of your own: drag a font file (TTF, OTF or WOFF) onto the canvas. The font goes with the presentation, and comes first in the font list. In advanced mode you also find “{addFont}” in “{panel}”.",
  "guide.text.fontFiles":
    "“{files}” under {export} shows the fonts, where they are used, and their licences. Check the licence before you share a presentation with a font you have bought.",
  "guide.text.palette":
    "A colour you choose from the palette follows the palette: change the palette colour, and everything that uses it changes. “{detach}” in the colour picker makes it a plain colour.",
  "guide.text.patterns":
    "In advanced mode you can choose “{pattern}” as a fill in the colour picker: stripes, dots, a grid or hatching. Lines can also be dashed or dotted.",
  "guide.layout": "Rulers and text sizes",
  "guide.layout.rulers":
    "In advanced mode there are rulers along the edge of the canvas. They measure the frame you are looking at.",
  "guide.layout.guides":
    "Drag from a ruler to make a guide. Elements snap to it, and it follows its frame. Drag it back onto the ruler to remove it.",
  "guide.layout.grid":
    "Right-click an empty place on the canvas to turn “{rulers}” off or on, or to turn on the “{grid}”.",
  "guide.layout.onScreen":
    "Select a text, and “{onScreen}” in the properties panel shows how large it is in each slide, as points in PowerPoint.",
  "guide.layout.textSizes":
    "In advanced mode, “{textSizes}” under “{more}” in the path panel shows whether titles and other texts have different sizes in different slides. “{equalize}” makes them equal.",
  "guide.media": "Video and sound",
  "guide.media.insert":
    "Insert a video or a sound file the way you insert an image: with “{fromFile}” in the menu “{insert}”, by dragging the file onto the canvas, or by pasting it.",
  "guide.media.formats":
    "MP4 video with H.264 plays almost everywhere. If this machine cannot play the file, Galatsa tells you.",
  "guide.media.play":
    "Select the video, and choose in the properties panel whether it starts “{arrival}” or “{click}”. There you can also play it while you work.",
  "guide.media.present":
    "When you present, {media} or a click on the video plays and pauses it. A click on the video does not go to the next slide.",
  "guide.media.more":
    "In advanced mode you can trim the start and the end, repeat, change the volume and choose the still picture. There you can also let a sound play on over the next slides, as background sound.",
  "guide.media.beside":
    "Video makes the presentation file large, and every save writes the whole file again. In “{files}” under {export} you can choose to keep the image files, video, sound and fonts in a folder beside the file. Saving is then quick. Galatsa also asks by itself when a save has taken long.",
  "guide.media.copy":
    "Important: when the media are in a folder beside the file, copy the file and the folder together. If you copy only the presentation file, to a USB stick for example, the video and sound are missing when you present. “{pack}” makes one file with everything in it, safe to send and move.",
  "guide.media.missing":
    "If the folder is missing when you open the presentation, Galatsa says which files are missing, and shows still pictures in their place. Press “{pointOut}” to show Galatsa where the folder is.",
  "guide.media.browsers":
    "The folder beside the file is in the app, and in Chrome and Edge. Firefox and Safari always save everything in one file.",
  "guide.import": "From other programs",
  "guide.import.slides":
    "PowerPoint and PDF: insert the file the way you insert an image. Each slide or page becomes a frame, and you get a path through them. Afterwards you are told what could not be brought along.",
  "guide.import.pptx":
    "From PowerPoint come the text, images, shapes, tables, colours and notes. Animations and transitions do not come along. Charts and SmartArt become marked boxes, so you see what was missing.",
  "guide.import.old":
    "An older PowerPoint file (.ppt) must first be saved as .pptx, in PowerPoint or LibreOffice.",
  "guide.import.svg":
    "An SVG drawing is inserted as an image. Right-click it and choose “{toShapes}”, and you can change each part on its own.",
  "guide.prezi": "From Prezi",
  "guide.prezi.what":
    "Galatsa cannot read Prezi's files directly. But Prezi can save a presentation as a PowerPoint file (“Download PPTX”) and as a PDF, with a paid plan (PDF needs Plus or higher). Both can be inserted into Galatsa.",
  "guide.prezi.order":
    "Try the PowerPoint file first. Each slide becomes a frame, and you get a path through them. If it does not look right, try the PDF: each page then becomes an image in a frame. It looks as it did in Prezi, but its text cannot be changed.",
  "guide.share.media":
    "Video and sound go into the HTML file. When they are large, they are put in a folder beside the HTML file. Then send and move the whole folder.",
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
  // Between keys that do the same thing: "A, B or C".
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
  // Finished presentations that come with the program (docs/adr/0091).
  "examples.heading": "Examples",
  "examples.open": "Open the example",
  "examples.openNamed": "Open “{name}”",
  "examples.absent":
    "The example could not be fetched. The first time it is opened in the browser, you must be online.",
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
  "assets.open": "Files in the presentation …",
  "assets.open.description":
    "See what takes room in the file, and tidy away what is not used",
  "assets.title": "Files in the presentation",
  "assets.empty": "The presentation has no image files or fonts.",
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
  "assets.media": "Video and sound",
  "assets.media.total":
    "{count, plural, one {# video or sound file} other {# video and sound files}}, {size} in all.",
  "assets.place": "Where the media files are",
  "assets.media.one": "All in one file",
  "assets.media.one.detail":
    "Image files, video, sound and fonts are in the presentation file. The file is easy to send and move, but every save writes the whole file again.",
  "assets.media.beside": "In a folder beside the file",
  "assets.media.beside.detail":
    "Image files, video, sound and fonts are in the folder “{folder}” beside the presentation file. The file has the reduced versions of the image files. Saving is quick, but the file and the folder must be moved and sent together.",
  "assets.media.besideNew":
    "Image files, video, sound and fonts go in a folder beside the presentation file. The file keeps the reduced versions of the image files. Saving is quick, but the file and the folder must be moved and sent together.",
  "assets.media.browserOnly":
    "This browser can only save the presentation as one file. In the app, or in Chrome and Edge, the media files can be kept in a folder beside the file.",
  "assets.media.pack": "Pack into one file …",
  "assets.media.small":
    "“Small” in an export makes only images smaller. Video and sound go at full size.",
  "media.packedName": "{name} (one file)",
  "media.offer":
    "Saving took {seconds} seconds. Keep the image files, video, sound and fonts in a folder beside the file? Saving is then quick, but the file and the folder must be moved and sent together.",
  "media.offer.yes": "Keep them in a folder",
  "media.offer.no": "No thanks",
  "media.goOn": "Go on without them",
  "media.checking": "Checking the media … {percent} %",
  "media.cancelCheck": "Cancel the check",
  "assets.fontFile": "{name} ({face})",
  "assets.face.regular": "regular",
  "assets.face.bold": "bold",
  "assets.face.italic": "italic",
  "assets.face.boldItalic": "bold italic",
  "assets.fonts": "Fonts",
  "assets.fontUsed":
    "{count, plural, =0 {not used} one {used in # element} other {used in # elements}}",
  "assets.fontLicense": "Licence",
  "assets.fontNoLicense": "The font file says nothing of its licence.",
  "assets.fontRemove": "Remove the font",
  "fonts.missing":
    "Text in the presentation uses a font the presentation does not have. It is shown in Noto Sans and marked with a red line. Add the font in advanced mode (Text styles, “Add a font …”).",
  "fonts.missingNamed":
    "The font “{name}” is missing or cannot be read. Text in it is shown in Noto Sans and marked with a red line.",
};
