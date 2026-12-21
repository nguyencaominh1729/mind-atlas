import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { alignQuoteToAnchors } from "@/lib/parsers/anchor-aligner";
import { parsePdfDocument } from "@/lib/parsers/pdf-parser";
import { inspectPptxMetadata, parsePptxDocument } from "@/lib/parsers/pptx-parser";

const SLIDE_CX = 12_192_000;
const SLIDE_CY = 6_858_000;

async function buildSyntheticPptx(): Promise<Uint8Array> {
  const zip = new JSZip();

  // Note: slide2.xml is intentionally placed BEFORE slide1.xml in <p:sldIdLst>
  // to verify true presentation ordering instead of filename sorting.
  zip.file(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rIdSlideFirst"/>
    <p:sldId id="257" r:id="rIdSlideSecond"/>
  </p:sldIdLst>
  <p:sldSz cx="${SLIDE_CX}" cy="${SLIDE_CY}" type="screen16x9"/>
</p:presentation>`,
  );

  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdSlideFirst" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
  <Relationship Id="rIdSlideSecond" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>`,
  );

  // Slide #1 in presentation order (stored at ppt/slides/slide2.xml):
  // Has ctrTitle, nested <p:grpSp> (2 levels deep), table <a:tbl>, image <p:pic>, and Speaker Notes.
  zip.file(
    "ppt/slides/slide2.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="2" name="Title 1"/>
          <p:cNvSpPr/>
          <p:nvPr><p:ph type="ctrTitle"/></p:nvPr>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm>
            <a:off x="609600" y="342900"/>
            <a:ext cx="10972800" cy="1028700"/>
          </a:xfrm>
        </p:spPr>
        <p:txBody>
          <a:p><a:r><a:t>Kiến trúc MindAtlas V1</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>

      <!-- Outer group: maps child space [0..3048000, 0..1714500] to slide [1219200..7315200, 1714500..5143500] (2x scale) -->
      <p:grpSp>
        <p:nvGrpSpPr><p:cNvPr id="10" name="OuterGroup"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
        <p:grpSpPr>
          <a:xfrm>
            <a:off x="1219200" y="1714500"/>
            <a:ext cx="6096000" cy="3429000"/>
            <a:chOff x="0" y="0"/>
            <a:chExt cx="3048000" cy="1714500"/>
          </a:xfrm>
        </p:grpSpPr>

        <!-- Inner nested group: maps child space [100000..1100000, 100000..600000] to outer [304800..2304800, 171450..1171450] (2x again => 4x total!) -->
        <p:grpSp>
          <p:nvGrpSpPr><p:cNvPr id="11" name="InnerGroup"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
          <p:grpSpPr>
            <a:xfrm>
              <a:off x="304800" y="171450"/>
              <a:ext cx="2000000" cy="1000000"/>
              <a:chOff x="100000" y="100000"/>
              <a:chExt cx="1000000" cy="500000"/>
            </a:xfrm>
          </p:grpSpPr>
          <p:sp>
            <p:nvSpPr><p:cNvPr id="12" name="NestedNote"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
            <p:spPr>
              <a:xfrm>
                <a:off x="100000" y="100000"/>
                <a:ext cx="500000" cy="250000"/>
              </a:xfrm>
            </p:spPr>
            <p:txBody>
              <a:p><a:r><a:t>Client-side OOXML group geometry &amp; citations</a:t></a:r></a:p>
            </p:txBody>
          </p:sp>
        </p:grpSp>
      </p:grpSp>

      <!-- Table shape -->
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="20" name="Metrics Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm>
          <a:off x="7620000" y="1714500"/>
          <a:ext cx="3657600" cy="1714500"/>
        </p:xfrm>
        <a:graphic>
          <a:graphicData>
            <a:tbl>
              <a:tr h="857250">
                <a:tc><a:txBody><a:p><a:r><a:t>Metric</a:t></a:r></a:p></a:txBody></a:tc>
                <a:tc><a:txBody><a:p><a:r><a:t>Limit</a:t></a:r></a:p></a:txBody></a:tc>
              </a:tr>
              <a:tr h="857250">
                <a:tc><a:txBody><a:p><a:r><a:t>Slides</a:t></a:r></a:p></a:txBody></a:tc>
                <a:tc><a:txBody><a:p><a:r><a:t>80 max</a:t></a:r></a:p></a:txBody></a:tc>
              </a:tr>
            </a:tbl>
          </a:graphicData>
        </a:graphic>
      </p:graphicFrame>

      <!-- Embedded Picture -->
      <p:pic>
        <p:nvPicPr>
          <p:cNvPr id="30" name="Architecture Diagram" descr="System pipeline diagram"/>
          <p:cNvPicPr/>
          <p:nvPr/>
        </p:nvPicPr>
        <p:blipFill>
          <a:blip r:embed="rIdImg1"/>
        </p:blipFill>
        <p:spPr>
          <a:xfrm>
            <a:off x="7620000" y="3771900"/>
            <a:ext cx="3657600" cy="2057400"/>
          </a:xfrm>
        </p:spPr>
      </p:pic>
    </p:spTree>
  </p:cSld>
</p:sld>`,
  );

  zip.file(
    "ppt/slides/_rels/slide2.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdNotes1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/diagram.png"/>
</Relationships>`,
  );

  zip.file(
    "ppt/notesSlides/notesSlide1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
         xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
        <p:txBody>
          <a:p><a:r><a:t>Nhấn mạnh toàn bộ bước đọc PPTX chạy cục bộ trên trình duyệt.</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Slide Number"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr>
        <p:txBody><a:p><a:r><a:t>1</a:t></a:r></a:p></p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:notes>`,
  );

  // Tiny 1x1 PNG bytes for embedded media fixture
  zip.file(
    "ppt/media/diagram.png",
    Uint8Array.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1,
      0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84,
      8, 215, 99, 96, 0, 0, 0, 2, 0, 1, 226, 33, 188, 51, 0, 0, 0, 0, 73, 69,
      78, 68, 174, 66, 96, 130,
    ]),
  );

  // Slide #2 in presentation order (stored at ppt/slides/slide1.xml)
  zip.file(
    "ppt/slides/slide1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title 2"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr>
          <a:xfrm>
            <a:off x="609600" y="342900"/>
            <a:ext cx="10972800" cy="857250"/>
          </a:xfrm>
        </p:spPr>
        <p:txBody>
          <a:p><a:r><a:t>Second Slide Overview</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Body 2"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm>
            <a:off x="609600" y="1500000"/>
            <a:ext cx="10000000" cy="2000000"/>
          </a:xfrm>
        </p:spPr>
        <p:txBody>
          <a:p><a:r><a:t>First takeaway paragraph.</a:t></a:r></a:p>
          <a:p><a:r><a:t>Second takeaway paragraph.</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`,
  );

  return zip.generateAsync({ type: "uint8array" });
}

describe("pptx-parser (OOXML client parser in Node Vitest)", () => {
  it("inspects metadata accurately before full parse", async () => {
    const bytes = await buildSyntheticPptx();
    const meta = await inspectPptxMetadata(bytes);

    expect(meta.slideCount).toBe(2);
    expect(meta.aspectRatio).toBeCloseTo(16 / 9, 4);
  });

  it("parses slides in true <p:sldId> order with EMU->0..1 geometry, nested groups, tables, images & speaker notes", async () => {
    const bytes = await buildSyntheticPptx();
    const progressEvents: Array<{ current: number; total: number; phase: string }> = [];

    const parsed = await parsePptxDocument(bytes, {
      onProgress: (p) => progressEvents.push(p),
    });

    expect(parsed.totalUnitCount).toBe(2);
    expect(parsed.units).toHaveLength(2);
    expect(progressEvents.length).toBeGreaterThanOrEqual(2);

    // Slide 1 comes from slide2.xml because of <p:sldId> order!
    const slide1 = parsed.units[0];
    expect(slide1.unitIndex).toBe(1);
    expect(slide1.aspectRatio).toBeCloseTo(16 / 9, 4);
    expect(slide1.heading).toBe("Kiến trúc MindAtlas V1");

    // Verify title rect: x=609600/12192000=0.05, y=342900/6858000=0.05, w=0.9, h=0.15
    const titleSpan = slide1.spans.find((s) => s.text.includes("Kiến trúc MindAtlas V1"));
    expect(titleSpan).toBeDefined();
    expect(titleSpan!.rect.x).toBeCloseTo(0.05, 4);
    expect(titleSpan!.rect.y).toBeCloseTo(0.05, 4);
    expect(titleSpan!.rect.w).toBeCloseTo(0.9, 4);
    expect(titleSpan!.rect.h).toBeCloseTo(0.15, 4);

    // Verify 2-level nested group shape coordinates:
    // Inner shape is at inner chOff (100000,100000) -> outer (304800,171450) -> slide (1219200 + 2*304800 = 1828800, 1714500 + 2*171450 = 2057400)
    // Width = 500000 * 2 (inner) * 2 (outer) = 2000000; Height = 250000 * 2 * 2 = 1000000
    const nestedSpan = slide1.spans.find((s) =>
      s.text.includes("Client-side OOXML group geometry & citations"),
    );
    expect(nestedSpan).toBeDefined();
    expect(nestedSpan!.rect.x).toBeCloseTo(1_828_800 / SLIDE_CX, 4);
    expect(nestedSpan!.rect.y).toBeCloseTo(2_057_400 / SLIDE_CY, 4);
    expect(nestedSpan!.rect.w).toBeCloseTo(2_000_000 / SLIDE_CX, 4);
    expect(nestedSpan!.rect.h).toBeCloseTo(1_000_000 / SLIDE_CY, 4);

    // Verify table extraction
    expect(slide1.plainText).toContain("Metric");
    expect(slide1.plainText).toContain("80 max");

    // Verify Speaker Notes extracted without slide number noise
    expect(slide1.speakerNotes).toBe(
      "Nhấn mạnh toàn bộ bước đọc PPTX chạy cục bộ trên trình duyệt.",
    );

    // Verify embedded image placement
    expect(slide1.media).toHaveLength(1);
    expect(slide1.media![0].path).toBe("ppt/media/diagram.png");
    expect(slide1.media![0].alt).toBe("System pipeline diagram");
    expect(slide1.media![0].rect.x).toBeCloseTo(7_620_000 / SLIDE_CX, 4);

    // Verify outline
    expect(parsed.outline).toEqual([
      { title: "Kiến trúc MindAtlas V1", unitIndex: 1, level: 0 },
      { title: "Second Slide Overview", unitIndex: 2, level: 0 },
    ]);

    // Verify anchor alignment works seamlessly on the parsed PPTX unit
    const anchorRes = alignQuoteToAnchors(
      slide1,
      "Client-side OOXML group geometry & citations",
    );
    expect(anchorRes.rects).toHaveLength(1);
    expect(anchorRes.confidence).toBe(1);
    expect(anchorRes.rects[0].x).toBeCloseTo(1_828_800 / SLIDE_CX, 3);
  });

  it("supports inclusive 1-based unitRange slicing", async () => {
    const bytes = await buildSyntheticPptx();
    const parsed = await parsePptxDocument(bytes, { unitRange: [2, 2] });

    expect(parsed.totalUnitCount).toBe(2);
    expect(parsed.units).toHaveLength(1);
    expect(parsed.units[0].unitIndex).toBe(2);
    expect(parsed.units[0].heading).toBe("Second Slide Overview");
  });

  it("honors pre-aborted and mid-parse AbortSignal cleanly", async () => {
    const bytes = await buildSyntheticPptx();

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      parsePptxDocument(bytes, { signal: preAborted.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });

    const midAbort = new AbortController();
    await expect(
      parsePptxDocument(bytes, {
        signal: midAbort.signal,
        onProgress: (p) => {
          if (p.current >= 1) midAbort.abort();
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("pdf-parser SSR boundary", () => {
  it("guards against Node/SSR execution without importing pdfjs-dist", async () => {
    await expect(parsePdfDocument(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).rejects.toThrow(
      /client-only/i,
    );
  });
});
