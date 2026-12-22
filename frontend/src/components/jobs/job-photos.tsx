"use client";

import { useQuery } from "@tanstack/react-query";
import { ImageOff } from "lucide-react";
import { fetchJobPhotos } from "@/lib/api/jobs";
import { formatShortDateTime } from "@/lib/format-date";

const messageStyle = { fontSize: "13px", color: "#737373", padding: "16px 0" } as const;

export function JobPhotos({ jobId }: { jobId: string }) {
  // Links expire after an hour; reopening the tab after 5 minutes fetches fresh ones.
  const photosQuery = useQuery({
    queryKey: ["job-photos", jobId],
    queryFn: () => fetchJobPhotos(jobId),
    staleTime: 5 * 60 * 1000,
  });

  if (photosQuery.isLoading) return <p style={messageStyle}>Loading photos…</p>;
  if (photosQuery.error) return <p style={{ ...messageStyle, color: "#991B1B" }}>Unable to load photos.</p>;

  const photos = photosQuery.data ?? [];
  if (photos.length === 0) {
    return <p style={messageStyle}>No photos yet. Photos the technician takes in the app appear here.</p>;
  }

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
        gap: "12px",
      }}
    >
      {photos.map((photo) => {
        const when = formatShortDateTime(photo.takenAt ?? photo.uploadedAt);
        const caption = (
          <div style={{ padding: "8px 10px" }}>
            <div style={{ fontSize: "12px", color: "#404040", fontWeight: 500 }}>{photo.technicianName}</div>
            <div style={{ fontSize: "12px", color: "#A3A3A3", fontVariantNumeric: "tabular-nums" }}>{when}</div>
          </div>
        );
        const frame = {
          border: "1px solid #E5E5E5",
          borderRadius: "10px",
          overflow: "hidden",
          backgroundColor: "#FAFAFA",
          display: "block",
          textDecoration: "none",
        } as const;

        if (!photo.url || !photo.thumbnailUrl) {
          return (
            <div key={photo.id} style={frame}>
              <div
                style={{
                  aspectRatio: "1 / 1",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  color: "#A3A3A3",
                  fontSize: "12px",
                }}
              >
                <ImageOff size={18} strokeWidth={1.5} />
                Preview not available
              </div>
              {caption}
            </div>
          );
        }

        return (
          <a
            key={photo.id}
            href={photo.url}
            target="_blank"
            rel="noopener noreferrer"
            title="Open full size"
            style={frame}
          >
            {/* Signed, expiring links to the API: next/image would cache and re-host them. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photo.thumbnailUrl}
              alt={`Job photo by ${photo.technicianName}, ${when}`}
              loading="lazy"
              style={{ width: "100%", aspectRatio: "1 / 1", objectFit: "cover", display: "block" }}
            />
            {caption}
          </a>
        );
      })}
    </div>
  );
}
