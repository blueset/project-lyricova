import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@lyricova/components/components/ui/card";
import { cn } from "@lyricova/components/utils";
import { zonedTime } from "@lyricova/components/utils/dateTime";

const sinceDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const { timeZone } = sinceDate.resolvedOptions();

interface CountUpCardProps {
  title: string;
  now: Date;
  time?: number;
  className?: string;
}

export function CountUpCard({ title, now, time, className }: CountUpCardProps) {
  let countUpValue = <>...</>;
  if (time != null) {
    const start = zonedTime(new Date(time), timeZone);
    const end = zonedTime(now, timeZone);
    // Count forward from the anniversary. end.since(start) balances months
    // from the other end, which can change the number of remaining days.
    const { years, months, days, hours, minutes, seconds } = start.until(end, {
      largestUnit: "year",
      smallestUnit: "second",
    });

    countUpValue = (
      <>
        {years !== 0 && (
          <>
            {years}
            <small>Y</small>
          </>
        )}
        {(years !== 0 || months !== 0) && (
          <>
            {months}
            <small>M</small>
          </>
        )}
        {days}
        <small>D</small>{" "}
        <small>
          {[hours, minutes, seconds]
            .map((part) => String(part).padStart(2, "0"))
            .join(":")}
        </small>
      </>
    );
  }
  return (
    <Card className={cn("@container/card", className)}>
      <CardHeader className="relative">
        <CardDescription>{title}</CardDescription>
        <CardTitle className="@[250px]/card:text-4xl text-2xl font-semibold tabular-nums">
          {countUpValue}
        </CardTitle>
      </CardHeader>
      <CardFooter>
        <CardDescription className="mt-1">
          since {time != null ? sinceDate.format(time) : "..."}
        </CardDescription>
      </CardFooter>
    </Card>
  );
}
