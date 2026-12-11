// Placeholder ad unit. Swap the inner markup for Google AdSense on the web
// and AdMob in the mobile apps. Premium users never render it.

export function AdSlot({ premium, onUpgrade, variant }: { premium: boolean; onUpgrade: () => void; variant: 'banner' | 'side' }) {
  if (premium) return null;
  return (
    <div className={`ad ad-${variant}`}>
      <span className="ad-label">Ad</span>
      <div className="ad-body">Your ad here — {variant === 'banner' ? '728×90' : '300×250'}</div>
      <button className="link" onClick={onUpgrade}>Remove ads with Premium</button>
    </div>
  );
}
