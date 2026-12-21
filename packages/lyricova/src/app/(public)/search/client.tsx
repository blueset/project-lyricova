"use client";

import { Divider } from "@/components/public/Divider";
import { Footer } from "@/components/public/Footer";
import { IndexHeader } from "@/components/public/IndexHeader";
import classes from "./index.module.scss";
import { Search, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { Entry } from "@/frontendUtils/restTypes";
import { SingleEntry } from "@/components/public/listing/SingleEntry";
import {
  domMin,
  LazyMotion,
  useReducedMotion,
  type Variants,
} from "framer-motion";
import * as m from "framer-motion/m";
import { useSearchParams } from "next/navigation";

const variants: Variants = {
  hidden: { opacity: 0, y: "-50%" },
  visible: (idx: number) => ({
    opacity: 1,
    y: 0,
    transition: {
      ease: "easeOut",
      delay: 0.1 * idx,
      duration: 0.2,
    },
  }),
};

export default function SearchClient() {
  const query = useSearchParams().get("q") ?? "";
  const [searchValue, setSearchValue] = useState(query);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [results, setResults] = useState<Entry[] | null>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    setSearchValue(query);
  }, [query]);

  useEffect(() => {
    if (!searchValue) {
      setResults(null);
      setStatus("idle");
      return;
    }

    setStatus("loading");
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ query: searchValue });
        const response = await fetch(`/api/search?${params}`, { signal });
        if (!response.ok) throw new Error(`Search failed (${response.status})`);
        const data: Entry[] = await response.json();
        if (signal.aborted) return;
        setResults(data);
        setStatus("idle");
      } catch (error) {
        if (signal.aborted) return;
        console.error("Search error:", error);
        setResults(null);
        setStatus("error");
      }
    }, 500);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchValue]);

  return (
    <>
      <IndexHeader />
      <Divider />
      <div className="lyricova-container verticalPadding">
        <div className={classes.inputGroup}>
          <input
            type="text"
            placeholder="Search..."
            className={classes.input}
            value={searchValue}
            onChange={(evt) => {
              const value = evt.target.value;
              setSearchValue(value);
              const url = new URL(window.location.href);
              url.searchParams.set("q", value);
              history.replaceState(null, "", url);
            }}
          />
          {status === "loading" ? (
            <LoaderCircle
              className={reducedMotion ? undefined : "animate-spin"}
            />
          ) : (
            <Search />
          )}
        </div>
      </div>
      <Divider />
      <LazyMotion features={domMin} strict>
        <m.div
          initial={reducedMotion ? false : "hidden"}
          animate="visible"
          aria-busy={status === "loading"}
        >
          {results?.map((entry, idx) => (
            <m.div key={entry.id} variants={variants} custom={idx}>
              <SingleEntry entry={entry} />
              <Divider />
            </m.div>
          ))}
          {(results?.length === 0 || status === "error") && (
            <m.div variants={variants} custom={0}>
              <div
                className={`lyricova-container verticalPadding ${classes.noResult}`}
                role={status === "error" ? "alert" : undefined}
              >
                {status === "error"
                  ? "Search failed. Please try again."
                  : "No result found."}
              </div>
              <Divider />
            </m.div>
          )}
        </m.div>
      </LazyMotion>
      <Footer />
    </>
  );
}
