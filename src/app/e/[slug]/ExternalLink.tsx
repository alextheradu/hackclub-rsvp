export function ExternalLink({ href }: { href: string }) {
  return (
    <a href={href} rel="noopener noreferrer nofollow" target="_blank">
      {new URL(href).host.replace(/^www\./, "")}
      <span aria-hidden="true"> ↗</span>
    </a>
  );
}
