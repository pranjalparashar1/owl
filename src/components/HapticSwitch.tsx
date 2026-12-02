/**
 * 2.2.2: haptics the way Kiron does them. A web page on an iPhone can't ask for a vibration, but
 * the phone ticks when a finger flips a real iOS switch (`<input type="checkbox" switch>`,
 * iOS 17.4+). So a control carries an invisible one stretched over it: the finger lands on the
 * switch, the phone ticks, and the tap carries on to the control (its click bubbles up). It ticks
 * on a real tap only: a hold, a drag or a timer is never a flip (WebKit requires the user's own
 * activation), so nothing can tick mid-gesture. Where there is no tick, nothing else changes.
 */
export function HapticSwitch({ ref }: { ref?: React.Ref<HTMLInputElement> }) {
  // `switch` isn't in React's input types yet; passed through as a plain attribute
  return (
    <input ref={ref} data-part="Haptic switch" className="hx" type="checkbox" tabIndex={-1} aria-hidden {...{ switch: '' }} />
  );
}
