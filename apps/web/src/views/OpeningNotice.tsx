import { Icon } from '../components';
import { openingWarning, usePlaceHours } from '../hours';
import { useNow } from '../clock';

/** A warning before going somewhere that is closed, or closes before or soon after you'd get there. From Google's hours. */
export function OpeningNotice({ googleId, arriveAt = null, name }: { googleId: string | null | undefined; arriveAt?: number | null; name?: string }) {
  const hours = usePlaceHours(googleId);
  const now = useNow();
  const warning = openingWarning(hours, now, arriveAt);
  if (!warning) return null;
  return (
    <p className={`opening-notice ${warning.tone}`} role="alert">
      <Icon name="alert" />
      <span>
        {name ? <strong>{name}: </strong> : null}
        {warning.text} <span className="faint">Hours: Powered by Google.</span>
      </span>
    </p>
  );
}
