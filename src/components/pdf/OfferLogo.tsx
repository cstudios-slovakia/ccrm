import React from "react";

/** Company logo that renders nothing (never a broken-image icon) when the URL is empty or fails to load. */
export const OfferLogo: React.FC<{ src?: string; alt?: string; className?: string; fallback?: React.ReactNode }> = ({
  src,
  alt,
  className,
  fallback = null,
}) => {
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null);
  if (!src || failedSrc === src) return <>{fallback}</>;
  return <img src={src} alt={alt || ""} className={className} onError={() => setFailedSrc(src)} />;
};
