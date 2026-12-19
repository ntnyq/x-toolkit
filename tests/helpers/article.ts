export interface ArticleStub {
  parentElement?: object | null
  querySelector: (selector: string) => object | null
  querySelectorAll: (selector: string) => Iterable<object>
}

export function createArticle(article: ArticleStub) {
  return article as Element
}
