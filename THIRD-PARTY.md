# Third-party sources

Gnomish Shell is under the [MIT licence](LICENSE). This file names what it contains or was made after.

## Shipped with the program

- [Electron](https://github.com/electron/electron) (MIT) and Chromium: their licences are in the program's folder, `LICENSE` and `LICENSES.chromium.html`.
- [koffi](https://koffi.dev) (MIT): its licence is in `node_modules/koffi`.

## Battery levels of mice and headsets (`src/charge`)

The makers do not publish how their receivers are asked for the charge. The code here was written for this project, but what to send and how to read the answer was found out by others.

The lists of models, the questions and the voltage tables mostly follow [Battery Hub](https://github.com/battery-hub/battery-hub), under this licence:

> MIT License
>
> Copyright (c) 2026 Battery Hub contributors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

These projects documented the protocols. None of their code is included here:

- [HeadsetControl](https://github.com/Sapd/HeadsetControl): headsets of SteelSeries, HyperX, Corsair, Logitech and others
- [OpenRazer](https://github.com/openrazer/openrazer): Razer mice
- [Solaar](https://github.com/pwr-Solaar/Solaar) and the `hid-logitech-hidpp` driver of Linux: Logitech HID++
- [rivalcfg](https://github.com/flozz/rivalcfg): SteelSeries mice

The names of makers and products belong to their owners, who have nothing to do with this project.
