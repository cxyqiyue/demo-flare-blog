export interface SearchResultItem {
  post: {
    id: string;
    slug: string;
    title: string;
    summary: string | null;
    tags: Array<string>;
  };
  score: number;
  matches: {
    title: string | null;
    summary: string | null;
    contentSnippet: string | null;
  };
}

export interface SearchPageProps {
  /** URL-owned draft; themes must send edits through onQueryChange. */
  query: string;
  /** Results belong to query; superseded requests must not be presented. */
  results: Array<SearchResultItem>;
  /** Includes the input debounce, metadata load, and result fetch. */
  isSearching: boolean;
  /** A settled metadata/result failure. Retry is supplied by the route. */
  isError: boolean;
  onRetry: () => void;
  onQueryChange: (query: string) => void;
  /** Cancel a pending URL edit before an IME composition starts. */
  onQueryCompositionStart?: () => void;
  onSelectPost: (slug: string) => void;
  onBack: () => void;
}
