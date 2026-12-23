import React, { useEffect, useState } from 'react';
import { Newspaper, ExternalLink, Clock, ChevronDown, ChevronUp, AlertCircle, KeyRound } from 'lucide-react';
import { UpstoxNewsItem } from '../types/upstox';
import { upstoxClient, UpstoxApiError } from '../api/upstoxClient';

interface StockNewsCardProps {
  symbol: string;
  instrumentKey?: string;
  hasToken: boolean;
}

function formatRelativeTime(timestampMs: number): string {
  if (!timestampMs || timestampMs <= 0) return 'Recent';
  const diffMs = Date.now() - timestampMs;
  if (diffMs < 0) return 'Just now';

  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  if (days === 1) return '1d ago';
  if (days <= 7) return `${days}d ago`;

  return new Date(timestampMs).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  });
}

export const StockNewsCard: React.FC<StockNewsCardProps> = ({
  symbol,
  instrumentKey,
  hasToken,
}) => {
  const [articles, setArticles] = useState<UpstoxNewsItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showAll, setShowAll] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;

    if (!hasToken || !instrumentKey) {
      setArticles([]);
      setErrorMsg(null);
      setIsLoading(false);
      return;
    }

    const fetchNews = async () => {
      setIsLoading(true);
      setErrorMsg(null);
      setShowAll(false);
      try {
        const items = await upstoxClient.getInstrumentNews(instrumentKey, 12);
        if (!cancelled) {
          setArticles(items);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          if (err instanceof UpstoxApiError) {
            setErrorMsg(err.message);
          } else {
            setErrorMsg((err as Error)?.message || 'Unable to load recent news.');
          }
          setArticles([]);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    fetchNews();

    return () => {
      cancelled = true;
    };
  }, [instrumentKey, hasToken, symbol]);

  const visibleArticles = showAll ? articles : articles.slice(0, 4);

  return (
    <div className="rounded-xl border border-terminal-border bg-terminal-card/90 p-4 shadow-sm space-y-3 font-sans">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-terminal-border/70 pb-2.5">
        <div className="flex items-center gap-2">
          <Newspaper className="h-4 w-4 text-indigo-400" />
          <span className="text-xs font-bold uppercase tracking-wider text-slate-200 font-mono">
            Market News (7D)
          </span>
          <span className="text-[11px] font-mono text-slate-400">
            &bull; {symbol}
          </span>
          {articles.length > 0 && (
            <span className="rounded-full bg-slate-800 border border-slate-700 px-2 py-0.5 text-[10px] font-mono font-semibold text-slate-300">
              {articles.length} {articles.length === 1 ? 'Article' : 'Articles'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 font-mono text-[10px]">
          <span className="rounded bg-indigo-500/10 border border-indigo-500/30 px-2 py-0.5 text-indigo-300 font-semibold">
            UPSTOX NEWS v2
          </span>
        </div>
      </div>

      {/* Body States */}
      {!hasToken ? (
        <div className="flex items-center gap-2.5 rounded-lg border border-slate-800 bg-terminal-bg/60 px-3 py-2.5 text-xs text-slate-400">
          <KeyRound className="h-4 w-4 text-amber-400 shrink-0" />
          <span>
            Connect an active Upstox API token in the header to stream the past 7 days of live market news for <strong className="text-slate-200">{symbol}</strong>.
          </span>
        </div>
      ) : isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="rounded-lg border border-terminal-border/60 bg-terminal-bg/50 p-3 space-y-2 animate-pulse"
            >
              <div className="h-3.5 w-3/4 rounded bg-slate-800" />
              <div className="h-3 w-full rounded bg-slate-800/70" />
              <div className="h-3 w-1/3 rounded bg-slate-800/60" />
            </div>
          ))}
        </div>
      ) : errorMsg ? (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <AlertCircle className="h-4 w-4 text-amber-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : articles.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-terminal-bg/50 px-3 py-3 text-xs text-slate-400 font-mono">
          No news articles published for {symbol} in the past 7 days.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {visibleArticles.map((article) => (
              <a
                key={article.id || article.link}
                href={article.link}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex gap-3 rounded-lg border border-terminal-border bg-terminal-bg/70 hover:bg-[#131c2e] hover:border-indigo-500/50 p-3 transition-all"
              >
                {article.thumbnail && (
                  <img
                    src={article.thumbnail}
                    alt=""
                    loading="lazy"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                    className="h-16 w-20 shrink-0 rounded-md object-cover border border-slate-800 bg-slate-900"
                  />
                )}
                <div className="min-w-0 flex-1 flex flex-col justify-between gap-1.5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-xs font-semibold text-slate-200 group-hover:text-indigo-300 transition-colors line-clamp-2 leading-snug">
                        {article.headline}
                      </h4>
                      <ExternalLink className="h-3.5 w-3.5 text-slate-500 group-hover:text-indigo-400 shrink-0 mt-0.5 transition-colors" />
                    </div>
                    {article.summary && (
                      <p className="mt-1 text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                        {article.summary}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-[10px] font-mono text-slate-500 pt-0.5">
                    <span className="inline-flex items-center gap-1 text-slate-400">
                      <Clock className="h-3 w-3" />
                      {formatRelativeTime(article.publishedAt)}
                    </span>
                    {article.source && (
                      <>
                        <span>&bull;</span>
                        <span className="truncate">{article.source}</span>
                      </>
                    )}
                  </div>
                </div>
              </a>
            ))}
          </div>

          {articles.length > 4 && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setShowAll((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-terminal-border bg-terminal-bg/80 hover:bg-slate-800 px-3 py-1 text-[11px] font-mono font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                {showAll ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    <span>Show Less</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    <span>Show All {articles.length} Articles</span>
                  </>
                )}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
