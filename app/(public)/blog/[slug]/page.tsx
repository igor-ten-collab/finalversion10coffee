import { cache } from "react"
import type { Metadata } from "next"
import { getBlogPost } from "@/lib/actions/blog"
import { getBlogSeo } from "@/lib/blog-seo"
import { notFoundMetadata } from "@/lib/not-found-metadata"
import SiteHeader from "@/components/landing/SiteHeader"
import LandingFooter from "@/components/landing/LandingFooter"
import Image from "next/image"
import Link from "next/link"
import { notFound } from "next/navigation"
import { getMediaUrl, type PayloadMediaRef } from "@/lib/media"
import styles from "./article.module.css"

interface Props {
  params: Promise<{ slug: string }>
}

function getImageUrl(coverImage: unknown): string | null {
  return getMediaUrl(coverImage as PayloadMediaRef | string | null, ["full", "card", "thumbnail"])
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  })
}

interface LexicalNode {
  type: string
  children?: LexicalNode[]
  text?: string
  format?: number
  tag?: string
  listType?: string
  url?: string
  headerState?: number
  fields?: { url?: string; newTab?: boolean }
  src?: string
  altText?: string
  value?: {
    url?: string
    filename?: string
    alt?: string
    sizes?: PayloadMediaRef["sizes"]
  }
}

const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e",
  ж: "zh", з: "z", и: "i", й: "j", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
  ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "",
  ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
}

function getNodeText(node: LexicalNode): string {
  if (node.text !== undefined) return node.text
  return node.children?.map(getNodeText).join("") || ""
}

function getHeadingId(node: LexicalNode, counts: Map<string, number>): string | undefined {
  const base = getNodeText(node)
    .toLowerCase()
    .split("")
    .map((char) => CYRILLIC[char] ?? char)
    .join("")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")

  if (!base) return undefined
  const count = (counts.get(base) || 0) + 1
  counts.set(base, count)
  return count === 1 ? base : `${base}-${count}`
}

function renderLexicalNode(
  node: LexicalNode,
  i: number,
  headingCounts: Map<string, number>,
): React.ReactNode {
  if (node.text !== undefined) {
    let el: React.ReactNode = node.text
    const f = node.format || 0
    if (f & 1) el = <strong key={i}>{el}</strong>
    if (f & 2) el = <em key={i}>{el}</em>
    if (f & 8) el = <u key={i}>{el}</u>
    if (f & 4) el = <s key={i}>{el}</s>
    if (f & 16) el = <code key={i}>{el}</code>
    return el
  }

  if (node.type === "linebreak") return <br key={i} />

  const children = node.children?.map((child, ci) => renderLexicalNode(child, ci, headingCounts))

  switch (node.type) {
    case "paragraph":
      return <p key={i}>{node.children && node.children.length > 0 ? children : <br />}</p>
    case "heading": {
      const tag = node.tag || "h3"
      const id = getHeadingId(node, headingCounts)
      if (tag === "h1") return <h1 key={i} id={id}>{children}</h1>
      if (tag === "h2") return <h2 key={i} id={id}>{children}</h2>
      if (tag === "h4") return <h4 key={i} id={id}>{children}</h4>
      if (tag === "h5") return <h5 key={i} id={id}>{children}</h5>
      if (tag === "h6") return <h6 key={i} id={id}>{children}</h6>
      return <h3 key={i} id={id}>{children}</h3>
    }
    case "list":
      return node.listType === "number" ? (
        <ol key={i}>{children}</ol>
      ) : (
        <ul key={i}>{children}</ul>
      )
    case "listitem":
      return <li key={i}>{children}</li>
    case "link":
      return (
        <a
          key={i}
          href={node.fields?.url}
          target={node.fields?.newTab ? "_blank" : undefined}
          rel={node.fields?.newTab ? "noopener noreferrer" : undefined}
        >
          {children}
        </a>
      )
    case "table":
      return <div key={i} className={styles.tableWrap}><table><tbody>{children}</tbody></table></div>
    case "tablerow":
      return <tr key={i}>{children}</tr>
    case "tablecell": {
      const Cell = (node.headerState || 0) > 0 ? "th" : "td"
      return <Cell key={i}>{children}</Cell>
    }
    case "upload": {
      const val = node.value
      const uploadSrc = node.src || getMediaUrl(val as PayloadMediaRef | null, ["full", "card", "thumbnail"])
      return uploadSrc ? (
        <figure key={i} className={styles.contentImage}>
          <Image
            src={uploadSrc}
            alt={node.altText || val?.alt || ""}
            width={1200}
            height={800}
            sizes="(min-width: 900px) 800px, 100vw"
          />
        </figure>
      ) : null
    }
    case "quote":
      return <blockquote key={i}>{children}</blockquote>
    case "horizontalrule":
      return <hr key={i} />
    default:
      return children ? <div key={i}>{children}</div> : null
  }
}

function renderContent(content: unknown) {
  if (!content) return null
  const headingCounts = new Map<string, number>()

  // Lexical JSON object (Payload v3 richText)
  if (typeof content === "object" && content !== null) {
    const root = (content as { root?: LexicalNode }).root
    if (root?.children) {
      return (
        <div className={styles.prose}>
          {root.children.map((node, i) => renderLexicalNode(node, i, headingCounts))}
        </div>
      )
    }
  }

  // String content (legacy or plain text)
  if (typeof content === "string") {
    try {
      const parsed = JSON.parse(content)
      if (parsed?.root?.children) {
        return (
          <div className={styles.prose}>
            {parsed.root.children.map((node: LexicalNode, i: number) =>
              renderLexicalNode(node, i, headingCounts)
            )}
          </div>
        )
      }
    } catch {
      // Plain text
    }
    return <div className={styles.prose}><p>{content}</p></div>
  }

  return null
}

export const revalidate = 300

const loadPost = cache(getBlogPost)

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const post = await loadPost(slug)

  if (!post) return notFoundMetadata

  const seo = getBlogSeo(slug)
  const title = seo?.title || String(post.title)
  const description = seo?.description || post.excerpt || undefined
  const canonical = `https://10coffee.ru/blog/${post.slug}`
  const imageUrl = getImageUrl(post.coverImage)

  return {
    title: seo ? { absolute: title } : title,
    description,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
      type: "article",
      publishedTime: post.publishedAt || undefined,
      modifiedTime: post.updatedAt,
      images: imageUrl ? [imageUrl] : undefined,
    },
  }
}

export default async function BlogArticlePage({ params }: Props) {
  const { slug } = await params
  const post = await loadPost(slug)

  if (!post) notFound()

  const imageUrl = getImageUrl(post.coverImage)
  const canonical = `https://10coffee.ru/blog/${post.slug}`
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: String(post.title),
      description: post.excerpt || undefined,
      mainEntityOfPage: canonical,
      datePublished: post.publishedAt || undefined,
      dateModified: post.updatedAt,
      image: imageUrl ? [new URL(imageUrl, canonical).toString()] : undefined,
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Блог", item: "https://10coffee.ru/blog" },
        { "@type": "ListItem", position: 2, name: String(post.title), item: canonical },
      ],
    },
  ]

  return (
    <>
      <SiteHeader />

      <article>
        <header className={styles.hero}>
          {imageUrl && (
            <Image
              src={imageUrl}
              alt={String(post.title)}
              fill
              priority
              sizes="100vw"
              className={styles.heroImage}
            />
          )}
          <div className={styles.heroOverlay} />
          <div className={styles.heroContent}>
            {post.publishedAt && (
              <time className={styles.heroDate} dateTime={post.publishedAt}>
                {formatDate(post.publishedAt as string)}
              </time>
            )}
            <h1 className={styles.heroTitle}>{post.title as string}</h1>
            {post.excerpt && (
              <p className={styles.heroExcerpt}>{post.excerpt as string}</p>
            )}
          </div>
        </header>

        <div className={styles.body}>
          <nav className={styles.breadcrumbs} aria-label="Хлебные крошки">
            <Link href="/blog">Блог</Link>
            <span aria-hidden="true">→</span>
            <span aria-current="page">{String(post.title)}</span>
          </nav>

          {renderContent(post.content)}
        </div>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }}
        />
      </article>

      <LandingFooter />
    </>
  )
}
