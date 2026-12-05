import { getLocale } from "@/paraglide/runtime";
import { getPostDate, type PostDateValue } from "./post-date.utils";

export function PostDate({
  date,
  className,
}: {
  date: PostDateValue;
  className?: string;
}) {
  const { dateTime, label } = getPostDate(date, getLocale());
  return (
    <time dateTime={dateTime} className={className}>
      {label}
    </time>
  );
}
