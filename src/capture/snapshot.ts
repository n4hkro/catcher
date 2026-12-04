import type { Protocol } from "devtools-protocol";

/** Remove disallowed documents AND their unused strings from the shared CDP string table. */
export function scopedSnapshot(
  snapshot: Protocol.DOMSnapshot.CaptureSnapshotResponse,
  allows: (url: string, frameId: string) => boolean,
): Protocol.DOMSnapshot.CaptureSnapshotResponse {
  const strings: string[] = [],
    remap = new Map<number, number>(),
    documents = new Map<number, number>();
  snapshot.documents.forEach((doc, i) => {
    if (allows(snapshot.strings[doc.documentURL] ?? "", snapshot.strings[doc.frameId] ?? ""))
      documents.set(i, documents.size);
  });
  function str(i: number) {
    if (i < 0) return i;
    let n = remap.get(i);
    if (n === undefined) {
      n = strings.length;
      strings.push(snapshot.strings[i] ?? "");
      remap.set(i, n);
    }
    return n;
  }
  const rare = (value: Protocol.DOMSnapshot.RareStringData | undefined) =>
    value && { index: value.index, value: value.value.map(str) };
  return {
    documents: snapshot.documents
      .filter((_d, i) => documents.has(i))
      .map((doc) => {
        const n = doc.nodes,
          l = doc.layout;
        const content = n.contentDocumentIndex;
        const filtered = content?.index.flatMap((index, i) => {
          const mapped = documents.get(content.value[i]!);
          return mapped === undefined ? [] : [{ index, value: mapped }];
        });
        return {
          documentURL: str(doc.documentURL),
          title: str(doc.title),
          baseURL: str(doc.baseURL),
          contentLanguage: str(doc.contentLanguage),
          encodingName: str(doc.encodingName),
          publicId: str(doc.publicId),
          systemId: str(doc.systemId),
          frameId: str(doc.frameId),
          scrollOffsetX: doc.scrollOffsetX,
          scrollOffsetY: doc.scrollOffsetY,
          contentWidth: doc.contentWidth,
          contentHeight: doc.contentHeight,
          nodes: {
            parentIndex: n.parentIndex,
            nodeType: n.nodeType,
            backendNodeId: n.backendNodeId,
            nodeName: n.nodeName?.map(str),
            nodeValue: n.nodeValue?.map(str),
            attributes: n.attributes?.map((a) => a.map(str)),
            shadowRootType: rare(n.shadowRootType),
            textValue: rare(n.textValue),
            inputValue: rare(n.inputValue),
            pseudoType: rare(n.pseudoType),
            pseudoIdentifier: rare(n.pseudoIdentifier),
            currentSourceURL: rare(n.currentSourceURL),
            originURL: rare(n.originURL),
            inputChecked: n.inputChecked,
            optionSelected: n.optionSelected,
            isClickable: n.isClickable,
            contentDocumentIndex: filtered && {
              index: filtered.map((x) => x.index),
              value: filtered.map((x) => x.value),
            },
          },
          layout: {
            nodeIndex: l.nodeIndex,
            styles: l.styles.map((s) => s.map(str)),
            bounds: l.bounds,
            text: l.text.map(str),
            stackingContexts: l.stackingContexts,
            paintOrders: l.paintOrders,
            offsetRects: l.offsetRects,
            scrollRects: l.scrollRects,
            clientRects: l.clientRects,
            blendedBackgroundColors: l.blendedBackgroundColors?.map(str),
            textColorOpacities: l.textColorOpacities,
          },
          textBoxes: doc.textBoxes,
        };
      }),
    strings,
  };
}

export const computedStyles = [
  "display",
  "visibility",
  "position",
  "z-index",
  "opacity",
  "color",
  "background-color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "white-space",
  "overflow",
  "transform",
  "border-radius",
  "box-shadow",
  "margin",
  "padding",
  "grid-template-columns",
  "flex-direction",
];
