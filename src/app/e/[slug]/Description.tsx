import { Fragment } from "react";
import { splitBlocks, splitInline } from "@/lib/rich-text";
import styles from "./page.module.css";

function RichLine({ text }: { text: string }) {
  return splitInline(text).map((part, index) => {
    const Weight = part.bold ? "strong" : Fragment;
    return (
      <Weight key={index}>
        {part.href ? (
          <a
            href={part.href}
            rel="noopener noreferrer nofollow"
            target="_blank"
          >
            {part.text}
          </a>
        ) : (
          part.text
        )}
      </Weight>
    );
  });
}

export function Description({ text }: { text: string }) {
  return (
    <div className={styles.description}>
      {splitBlocks(text).map((block, index) =>
        "items" in block ? (
          <ul key={index}>
            {block.items.map((item, at) => (
              <li key={at}>
                <RichLine text={item} />
              </li>
            ))}
          </ul>
        ) : (
          <p key={index}>
            <RichLine text={block.text} />
          </p>
        ),
      )}
    </div>
  );
}
