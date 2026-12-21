import { ImageResponse } from "next/og";

export const alt = "MindAtlas — Editorial Knowledge Studio";

export const size = {
  width: 1200,
  height: 630,
};

export const contentType = "image/png";

const CAPABILITY_PILLS = [
  { label: "PDF & PPTX", dot: "#8F6626" },
  { label: "OCR Bản scan", dot: "#B86E14" },
  { label: "Cross-Atlas 2–4 file", dot: "#B34B30" },
  { label: "Kiểm chứng trích dẫn", dot: "#2E6E56" },
] as const;

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "#FAF8F4",
          color: "#1C1A17",
          position: "relative",
        }}
      >
        {/* Top Warm Amber Editorial Rule */}
        <div
          style={{
            width: "100%",
            height: 6,
            backgroundColor: "#B86E14",
            display: "flex",
          }}
        />

        {/* Inner Architectural Frame */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            padding: "42px 56px 38px 56px",
          }}
        >
          {/* Top Studio Header Bar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 14,
              }}
            >
              {/* Compass Emblem */}
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 10,
                  backgroundColor: "#FDF3E3",
                  border: "1.5px solid #E6C28B",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#94550C"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="10" />
                  <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
                </svg>
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <span
                  style={{
                    fontSize: 28,
                    fontWeight: 700,
                    letterSpacing: "-0.025em",
                    color: "#1C1A17",
                  }}
                >
                  MindAtlas
                </span>
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: "#94550C",
                    backgroundColor: "#FDF3E3",
                    border: "1px solid #E6C28B",
                    borderRadius: 6,
                    padding: "4px 10px",
                    letterSpacing: "0.06em",
                  }}
                >
                  V2.2
                </span>
              </div>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 13,
                color: "#787166",
                letterSpacing: "0.08em",
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 9999,
                  backgroundColor: "#2B6D4B",
                }}
              />
              <span>LOCAL-FIRST · BYOK · WARM PAPER</span>
            </div>
          </div>

          {/* Main 2-Column Editorial Composition */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 44,
              marginTop: 8,
              marginBottom: 8,
            }}
          >
            {/* Left: Brand Headline, Description & Capability Pills */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                maxWidth: 660,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  marginBottom: 16,
                }}
              >
                <span
                  style={{
                    width: 28,
                    height: 2,
                    backgroundColor: "#B86E14",
                  }}
                />
                <span
                  style={{
                    fontSize: 14,
                    letterSpacing: "0.1em",
                    color: "#94550C",
                  }}
                >
                  BẢN ĐỒ TRI THỨC TƯƠNG TÁC
                </span>
              </div>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  fontSize: 48,
                  lineHeight: 1.16,
                  letterSpacing: "-0.03em",
                  color: "#1C1A17",
                  marginBottom: 20,
                }}
              >
                <span>MindAtlas —</span>
                <span style={{ color: "#B86E14" }}>
                  Editorial Knowledge Studio
                </span>
              </div>

              <div
                style={{
                  display: "flex",
                  fontSize: 21,
                  lineHeight: 1.5,
                  color: "#5A544B",
                  marginBottom: 28,
                }}
              >
                Biến PDF, slide PPTX và bản scan OCR thành bản đồ tri thức trực
                quan — hỗ trợ đối chiếu đa tài liệu và kiểm chứng trích dẫn gốc
                hai chiều.
              </div>

              {/* Capability Pills */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 10,
                }}
              >
                {CAPABILITY_PILLS.map((pill) => (
                  <div
                    key={pill.label}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "8px 14px",
                      borderRadius: 8,
                      backgroundColor: "#FFFFFF",
                      border: "1px solid #CFC6B7",
                      fontSize: 15,
                      color: "#1C1A17",
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 9999,
                        backgroundColor: pill.dot,
                      }}
                    />
                    <span>{pill.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: Miniature Editorial Knowledge Canvas Card */}
            <div
              style={{
                width: 388,
                height: 356,
                borderRadius: 14,
                backgroundColor: "#F3EFE7",
                border: "1px solid #CFC6B7",
                padding: 20,
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                boxShadow: "0 12px 32px rgba(28, 26, 23, 0.08)",
              }}
            >
              {/* Panel Top Header */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingBottom: 12,
                  borderBottom: "1px solid #E2DBD0",
                }}
              >
                <span
                  style={{
                    fontSize: 12,
                    letterSpacing: "0.08em",
                    color: "#787166",
                  }}
                >
                  INFINITE KNOWLEDGE CANVAS
                </span>
                <span
                  style={{
                    fontSize: 11,
                    color: "#94550C",
                    backgroundColor: "#FDF3E3",
                    border: "1px solid #E6C28B",
                    borderRadius: 5,
                    padding: "3px 8px",
                  }}
                >
                  100% · Tóm tắt
                </span>
              </div>

              {/* Root Node */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  backgroundColor: "#FFFFFF",
                  border: "1px solid #E6C28B",
                  borderLeft: "4px solid #B86E14",
                  borderRadius: 8,
                  padding: "12px 14px",
                  gap: 6,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: 11,
                    color: "#94550C",
                    letterSpacing: "0.06em",
                  }}
                >
                  <span>TÀI LIỆU · ĐỐI CHIẾU</span>
                  <span style={{ color: "#787166" }}>tr. 01–48</span>
                </div>
                <div
                  style={{
                    fontSize: 16,
                    color: "#1C1A17",
                    lineHeight: 1.35,
                  }}
                >
                  Tổng hợp luận điểm PDF, PPTX &amp; OCR
                </div>
              </div>

              {/* Hierarchy Connector Lines */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "center",
                  height: 22,
                }}
              >
                <svg width="240" height="22" viewBox="0 0 240 22" fill="none">
                  <path
                    d="M120 0 V10 M52 10 H188 M52 10 V22 M188 10 V22"
                    stroke="#A69C8C"
                    strokeWidth="1.5"
                  />
                </svg>
              </div>

              {/* Two Linked Evidence / Cross-Atlas Cards */}
              <div
                style={{
                  display: "flex",
                  gap: 12,
                }}
              >
                <div
                  style={{
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    backgroundColor: "#FFFFFF",
                    border: "1px solid #CFC6B7",
                    borderLeft: "3px solid #2E6E56",
                    borderRadius: 8,
                    padding: "11px 12px",
                    gap: 6,
                  }}
                >
                  <span
                    style={{
                      fontSize: 10,
                      letterSpacing: "0.06em",
                      color: "#2E6E56",
                    }}
                  >
                    BẰNG CHỨNG · tr. 14
                  </span>
                  <span
                    style={{
                      fontSize: 13.5,
                      color: "#1C1A17",
                      lineHeight: 1.4,
                    }}
                  >
                    Mở đúng đoạn gốc &amp; khung tô sáng
                  </span>
                </div>

                <div
                  style={{
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    backgroundColor: "#FFFFFF",
                    border: "1px solid #CFC6B7",
                    borderLeft: "3px solid #B34B30",
                    borderRadius: 8,
                    padding: "11px 12px",
                    gap: 6,
                  }}
                >
                  <span
                    style={{
                      fontSize: 10,
                      letterSpacing: "0.06em",
                      color: "#B34B30",
                    }}
                  >
                    CROSS-ATLAS · 3 FILE
                  </span>
                  <span
                    style={{
                      fontSize: 13.5,
                      color: "#1C1A17",
                      lineHeight: 1.4,
                    }}
                  >
                    So sánh đồng thuận &amp; mâu thuẫn
                  </span>
                </div>
              </div>

              {/* Mini Footer Status */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingTop: 10,
                  borderTop: "1px solid #E2DBD0",
                  fontSize: 11.5,
                  color: "#5A544B",
                }}
              >
                <span>Xuất PNG · SVG · Obsidian · Anki</span>
                <span
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    color: "#2B6D4B",
                  }}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#2B6D4B"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  <span>Đã kiểm chứng</span>
                </span>
              </div>
            </div>
          </div>

          {/* Bottom Editorial Hairline Footer */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              paddingTop: 18,
              borderTop: "1px solid #E2DBD0",
              fontSize: 15,
              color: "#787166",
            }}
          >
            <span style={{ color: "#5A544B" }}>
              mind-atlas-topaz.vercel.app
            </span>
            <span>
              PDF · PPTX · OCR · Cross-Atlas · Kiểm chứng trích dẫn nguồn
            </span>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
    },
  );
}
