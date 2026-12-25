<div align="center">

<img src="icons/icon128.png" alt="Alt-Zoom icon" width="128">

# Alt-Zoom

*Zoom into part of a page with the mouse, like a pinch on a touchpad.*

[![Chrome extension](https://img.shields.io/badge/Chrome-Extension-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://www.google.com/chrome/) [![Version](https://img.shields.io/github/manifest-json/v/TheTahsinShahriar/Alt-Zoom?style=for-the-badge&label=Version&color=555)](manifest.json) [![License](https://img.shields.io/badge/License-GPLv3-1259c9?style=for-the-badge)](LICENSE)

[Install](#install) • [Use](#use) • [Settings](#settings) • [How it works](#how-it-works)

</div>

Hold Alt and scroll. The page zooms in on the spot under your cursor, and the layout stays as it is. Chrome's own zoom resizes the whole page instead.

## Install

1. Download this repository with **Code**, then **Download ZIP**, and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder.
4. Reload the tabs you already had open.

It needs Chrome 120 or later.

## Use

| Action | Keys |
| --- | --- |
| Zoom in or out | Hold Alt and scroll |
| Go back to 100% | Press Esc, or hold Alt and click the scroll wheel |
| Move around while zoomed | Scroll as usual, or use the scrollbars |

Click the extension's icon to open the settings. They save themselves and work in open tabs at once.

## Settings

| Setting | Choices |
| --- | --- |
| Zoom while holding | Alt, the right mouse button, the left mouse button or Ctrl |
| Speed | Slower (0.3), Normal (0.4), Faster (0.5), or your own from 0.025 to 2. At 0.4, one step of a normal mouse wheel makes the page 1.4 times as large |
| Smoothness | Off (1 step), Normal (4 steps), High (6 steps), or your own from 1 to 20 |
| Turn off on these sites | One site per line, subdomains included |

The advanced settings fix problems on some sites. All but the red outline are on by default.

- **Ignore small scroll movements** waits until small movements add up, so a light touch on a touchpad doesn't start a zoom. The default is 30.
- **Keep headers and bars in place** pins the fixed and sticky parts of a page while you zoom. It can also make them see-through.
- **Keep menus and tooltips on the screen** shows the ones that open while you are zoomed in at their normal size and place.
- **Outline the moved ones in red** marks the menus and tooltips it moved.

If a page looks wrong while zoomed, try turning these off one at a time.

Good to know:

- With the left button, hold it still and scroll. If you move first, you are selecting or dragging, and scrolling works as usual.
- With Ctrl, Chrome's own zoom still works with Ctrl and plus or minus, or a pinch on a touchpad.
- The zoom ends when you resize the window, start a fullscreen video, or go to another page of a site.

## How it works

The zoom is a CSS transform, so the page doesn't reflow. Frames pass their scrolling on to the main page. All changes sit in one stylesheet and one attribute, and going back to 100% removes both.

![Diagram of how the parts work together](architecture.svg)

Extensions can't run on Chrome's own pages or in the Chrome Web Store. Chrome's PDF viewer limits what extensions can do, so Alt-Zoom may not work there.

## Files

| File | Job |
| --- | --- |
| `content/input.js` | Listens for the keys, the mouse buttons and the wheel |
| `content/zoom.js` | Works out the zoom level, animates it and keeps the same spot under the pointer |
| `content/page.js` | Prepares the page, fixes fixed, sticky and absolute elements, and puts it all back |
| `content/frames.js` | Zooming from inside frames |
| `settings.js` | The settings, their defaults and limits |
| `options/` | The settings page |
| `background.js` | Opens the settings, and makes the key that frames sign their messages with |
| `tests/` | Tests in a real Chrome |

To run the tests you need Node 22 or later and Chrome for Testing. Set `CHROME` to its path if it isn't found, then run `node tests/run.mjs`.

## Privacy

Your settings are saved in Chrome, which syncs them if you have sync turned on. Alt-Zoom has no server and no analytics.

## License

By Tahsin Shahriar, under the [GNU General Public License v3.0](LICENSE).
