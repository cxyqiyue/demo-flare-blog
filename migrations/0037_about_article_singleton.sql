-- Fail closed if legacy duplicate About rows exist; never discard article content.
CREATE UNIQUE INDEX about_article_singleton_idx ON about_article ((1 = 1));
