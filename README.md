# COD Master Audio V8 Pro beta

Local mastering workstation for Android and desktop browsers. No server-side processing or online dependencies.

- Download the HTML from the latest V8 release and open it in current Chrome or Edge. On Android, install the APK from the same release. Debug-signature updates may require uninstalling the old APK after backing up your exports.
- Open one mix or up to six aligned mono/stereo stems. Track gain adjustments require re-rendering. Maximum track duration 12 minutes, input sample total capped at 55 million floats; lower-RAM phones may need shorter tracks.
- Select a preset or adjust the rack. Live FX previews the fixed rack. Master renders offline, applies the optional 2-second adaptive EQ, normalizes toward a target LUFS and applies a predictive block limiter. Listen to Source, Master or Delta; level match only changes playback gains, not export.
- Click timeline or analysis row to seek; select a row and enable loop to audition the window. The color strip groups analysis windows for display; it does not detect song structure. Spectrum and stereo phase are measured during monitor playback.
- Export WAV PCM stereo 48 kHz, 16/24 bit. Android uses the system save picker. Browser downloads the file. Settings are stored locally when localStorage is permitted.

LUFS and 4x interpolated peak values are estimates, not certified BS.1770 true peak. Short/momentary values are available for the rendered stereo A/B listening modes; delta, live effects and mono/side use actual monitor RMS and peak. Delta includes timing effects from DSP. Native MP3 encoding, neural restoration and automatic stem extraction are not implemented.

Run `node tests/mobile-dsp.cjs` for synthetic audio smoke tests. Android Actions builds debug APKs and publishes APK plus standalone HTML for each beta. Physical-device testing is still needed.

V8 automatically analyzes and renders when a file is opened or dropped, unless Auto Master on open is unchecked. Its diagnostic report uses sampled FFT band energies and within-track quantiles, conservative 400/800 Hz EQ and section EQ at 3.7, 7.5 and 11.5 kHz. These are measurements and DSP heuristics, not neural restoration, vocal isolation or commercial-genre benchmarks. A browser can export a JSON diagnosis report. Progress indicates processing stages, not a precise percentage of elapsed work.
