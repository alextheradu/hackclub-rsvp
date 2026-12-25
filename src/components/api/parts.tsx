import { ENDPOINTS, type Method } from "@/lib/api/endpoints";
import styles from "@/app/docs/page.module.css";

export function MethodTag({ method }: { method: Method }) {
  return (
    <span className={`${styles.method} ${styles[method.toLowerCase()]}`}>
      {method}
    </span>
  );
}

export function Code({ label, children }: { label: string; children: string }) {
  return (
    <figure className={styles.code}>
      <figcaption className={styles.codeLabel}>{label}</figcaption>
      {/* Focusable so keyboard users can scroll long lines. */}
      <pre tabIndex={0}>
        <code>{children}</code>
      </pre>
    </figure>
  );
}

export function EndpointTable() {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Endpoint</th>
            <th scope="col">Auth</th>
            <th scope="col">What it does</th>
          </tr>
        </thead>
        <tbody>
          {ENDPOINTS.map(({ method, path, auth, what, anchor }) => (
            <tr key={method + path}>
              <td className={styles.nowrap}>
                <MethodTag method={method} /> <code>{path}</code>
              </td>
              <td className={styles.nowrap}>{auth}</td>
              <td>
                <a href={`#${anchor}`}>{what}</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
