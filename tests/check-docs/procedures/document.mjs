import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check, collectAnchors } from '../../../scripts/check-docs.mjs';

const root = new URL('../../../', import.meta.url);
const writingPath = 'skills/coding/writing.md';
const documentPath = 'skills/coding/document-production.md';
const visionPath = 'skills/media-analysis/vision.md';
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const writing = read(writingPath);
const documentGuide = read(documentPath);

function section(heading, guide = documentGuide) {
  const body = guide.split('## ' + heading + '\n')[1]?.split('\n## ')[0];
  assert.ok(body, 'Missing procedure: ' + heading);
  return body;
}

function row(table, label) {
  const line = table.split('\n').find((entry) => entry.startsWith('| ' + label + ' |'));
  assert.ok(line, 'Missing readback case: ' + label);
  return line.split('|').slice(2, -1).map((field) => field.trim());
}

test('root and leaf inherit the current doc review route while partner communication keeps its existing owner', async () => {
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  const leafIndex = read('workflows/AGENTS.leaf.md').split('## Leaf index')[1];
  const [writingRoute] = leafIndex.split('\n').filter((line) => line.includes('](../' + writingPath + ')'));
  assert.match(writingRoute, /doc review/);
  assert.doesNotMatch(writingRoute, /partner communications/);
  assert.match(leafIndex, /^.*partner communications[^\n]*doctrine:everyday-tasks/m);
  const entry = writing.split('\n\n').find((paragraph) => paragraph.startsWith('For document production or review,'));
  assert.ok(entry, 'Expected a separate document procedure entry');
  for (const anchor of ['presentation-and-pdf-handoff', 'page-and-field-verification', 'held-signature-drafts']) {
    assert.ok(entry.includes('(document-production.md#' + anchor + ')'));
    assert.ok(collectAnchors(documentGuide).has(anchor));
  }
  assert.match(read(visionPath), /document-production\.md#presentation-and-pdf-handoff/);
  assert.deepEqual(await check({ root: fileURLToPath(root), paths: [writingPath, documentPath, visionPath] }), []);
});

test('a clean presentation review edits the copy and checks open formats, notes, assets, reading order and overflow', () => {
  const deck = section('Presentation and PDF handoff');
  assert.match(deck, /Close the authoring session[\s\S]+open the exact saved presentation and PDF/);
  assert.match(deck, /change a text object, save and reopen the copy[\s\S]+Keep the paired originals intact/);
  assert.match(deck, /speaker notes and the object reading order/);
  assert.match(deck, /test navigation keys in both directions, and check clipping and focus at each requested viewport/);
  assert.match(deck, /original title remains in the delivered source/);
  assert.match(deck, /Leave unsupported or unavailable checks unverified/);
});

test('presentation evidence distinguishes matching, lost-note, stale-PDF and corrupt-PDF readbacks', () => {
  const deck = section('Presentation and PDF handoff');
  const [revision, note, pdfRevision, result, decision] = row(deck, 'Matching pair');
  assert.equal(pdfRevision, revision);
  assert.equal(note, 'Open with the sample');
  assert.equal(result, 'opened');
  assert.match(decision, /Continue to slide and page checks/);

  const [editable, lostNote, validPdf, openedPdf, noteDecision] = row(deck, 'Lost note');
  assert.deepEqual([editable, validPdf, openedPdf], [revision, pdfRevision, result]);
  assert.notEqual(lostNote, note);
  assert.match(noteDecision, /Hold the editable handoff/);

  const [current, retainedNote, stalePdf, visiblePdf, revisionDecision] = row(deck, 'Stale export');
  assert.deepEqual([current, retainedNote, visiblePdf], [revision, note, result]);
  assert.notEqual(stalePdf, current);
  assert.match(revisionDecision, /Export again from the saved editable revision/);

  const [source, intactNote, sameRevision, unreadablePdf, corruptDecision] = row(deck, 'Corrupt export');
  assert.deepEqual([source, intactNote, sameRevision], [revision, note, pdfRevision]);
  assert.notEqual(unreadablePdf, result);
  assert.match(corruptDecision, /Regenerate and reopen the PDF/);
});

test('the presentation rehearsal separates missing assets from clipped layout', () => {
  const deck = section('Presentation and PDF handoff');
  assert.match(deck, /inspect slide 2 and PDF page 2 at the intended scale/i);
  assert.match(deck, /access to the authoring directory removed from the consumer path/);
  const [editable, pdf, acceptance] = row(deck, 'Diagram and caption');
  const [editableWithMissing, blankPdf, missingDecision] = row(deck, 'Missing diagram');
  const [editableWithClipping, clippedPdf, clippedDecision] = row(deck, 'Clipped caption');
  assert.equal(editableWithMissing, editable);
  assert.equal(editableWithClipping, editable);
  assert.notEqual(blankPdf, pdf);
  assert.notEqual(clippedPdf, pdf);
  assert.notEqual(blankPdf, clippedPdf);
  assert.match(acceptance, /Accept the asset and layout checks/);
  assert.match(missingDecision, /Repair the PDF export/);
  assert.match(clippedDecision, /Correct and reopen the export/);
});

test('held draft map covers both recipients and distinguishes missing, misassigned and overflowing fields', () => {
  const draft = section('Held signature drafts');
  assert.match(draft, /Before each placement, verify the selected workspace or destination, draft envelope ID, document or attachment ID, its revision or digest, and recipient ID/);
  assert.match(draft, /Save as a held draft and reopen it by ID\. Confirm it is still held/);
  assert.match(draft, /A changed viewport invalidates the prior screen measurement/);
  assert.match(draft, /Leave the envelope held/);
  assert.match(draft, /message approval\]\(\.\.\/everyday-tasks\/messages\.md\)/);

  const pageSize = /(\d+) × (\d+) pt/.exec(draft);
  assert.ok(pageSize, 'The form must identify the page dimensions');
  const [pageWidth, pageHeight] = pageSize.slice(1).map(Number);
  const fields = ['A signature', 'A date', 'B signature', 'B date'].map((name) => [name, ...row(draft, name)]);
  assert.deepEqual(fields.map(([, page, , recipient]) => [page, recipient]), [
    ['1', 'A'], ['1', 'A'], ['2', 'B'], ['2', 'B'],
  ]);
  for (const [name, , anchor, , box] of fields) {
    const [x, y, width, height] = box.split(', ').map(Number);
    assert.ok(anchor && x >= 0 && y >= 0 && width > 0 && height > 0, name);
    assert.ok(x + width <= pageWidth && y + height <= pageHeight, name);
  }
  assert.equal(row(draft, 'B date')[2], 'B');
  assert.match(draft, /B date field assigned to A fails even if the box matches/);
  assert.match(draft, /A missing A date fails inventory/);

  const overflow = /B signature read back at ([\d, ]+) extends/.exec(draft);
  assert.ok(overflow, 'Expected a specific overflowing readback');
  const [, y, , height] = overflow[1].split(', ').map(Number);
  assert.ok(y + height > pageHeight, 'The overflow case must cross the bottom edge');
  assert.match(draft, /changed viewport with no fresh measurement leaves placement unverified/);
});

test('a matching field map cannot accept a changed identity after reopening the draft', () => {
  const draft = section('Held signature drafts');
  assert.match(draft, /Before comparing any fields, reconcile the reopened destination, envelope ID, document or attachment ID, and its revision or digest with the expected record/);
  assert.match(draft, /Hold the draft on any mismatch or missing identity/);
  const [workspace, envelope, document, revision, fields, decision] = row(draft, 'Matching draft');
  assert.match(decision, /Accept the draft check/);

  const [sameWorkspace, sameEnvelope, sameDocument, changedRevision, sameFields, revisionDecision] = row(draft, 'Changed document revision');
  assert.deepEqual([sameWorkspace, sameEnvelope, sameDocument, sameFields], [workspace, envelope, document, fields]);
  assert.notEqual(changedRevision, revision);
  assert.match(revisionDecision, /Hold for identity mismatch/);

  const [swapWorkspace, swapEnvelope, changedDocument, swapRevision, swapFields, swapDecision] = row(draft, 'Replaced attachment');
  assert.deepEqual([swapWorkspace, swapEnvelope, swapRevision, swapFields], [workspace, envelope, revision, fields]);
  assert.notEqual(changedDocument, document);
  assert.match(swapDecision, /Hold for identity mismatch/);

  const [changedWorkspace, otherEnvelope, otherDocument, otherRevision, otherFields, workspaceDecision] = row(draft, 'Different destination');
  assert.deepEqual([otherEnvelope, otherDocument, otherRevision, otherFields], [envelope, document, revision, fields]);
  assert.notEqual(changedWorkspace, workspace);
  assert.match(workspaceDecision, /Hold for identity mismatch/);
});

test('document review holds a mismatched canonical target, preserves prior fields, and rejects incorrect bilingual order and hidden OCR', () => {
  const pages = section('Page and field verification');
  assert.match(pages, /resolve its canonical document ID, current revision, target section and related asset versions/);
  assert.match(pages, /read back the changed region and its immediate context from that same canonical document/);
  assert.match(pages, /Hold an ambiguous target or a changed revision/);
  assert.match(pages, /inventory existing entries first[\s\S]+compare those entries and the approved addition/);
  assert.match(pages, /source locator and literal value[\s\S]+target page and anchor/);
  assert.match(pages, /visibly label uncertain characters or values for review/);
  assert.match(pages, /S1, T1, S2, T2[\s\S]+S1, S2, T1, T2 breaks pairing/);
  assert.match(pages, /A hidden match fails even when the rendered area is blank/);
  assert.match(pages, /If a relevant layer cannot be inspected, leave removal unverified and hold the file/);
});

test('the page reconciliation records both corrections and rechecks the dependent page', () => {
  const pages = section('Page and field verification');
  const [crateSource, crateValue, crateTarget, crateBox, firstCrate, fixedCrate] = row(pages, 'Crate code');
  const [massSource, massValue, massTarget, massBox, firstMass, fixedMass] = row(pages, 'Gross mass');
  const [summarySource, summaryValue, summaryTarget, summaryBox, firstSummary, fixedSummary] = row(pages, 'Summary mass');

  assert.notEqual(crateSource, massSource);
  assert.equal(massSource, summarySource);
  assert.equal(massValue, summaryValue);
  assert.match(crateTarget, /^1 \//);
  assert.match(massTarget, /^1 \//);
  assert.match(summaryTarget, /^2 \//);
  assert.equal(firstCrate, 'absent');
  assert.equal(fixedCrate, crateValue + ' / ' + crateBox);

  const [firstMassValue, firstMassBox] = firstMass.split(' / ');
  const [firstX, , firstWidth] = firstMassBox.split(', ').map(Number);
  const [fixedX, , fixedWidth] = massBox.split(', ').map(Number);
  const pageWidth = Number(/(\d+) × \d+ pt/.exec(pages)?.[1]);
  assert.equal(firstMassValue, massValue);
  assert.ok(firstX + firstWidth > pageWidth);
  assert.ok(fixedX + fixedWidth <= pageWidth);
  assert.equal(fixedMass, massValue + ' / ' + massBox);
  assert.equal(fixedSummary, summaryValue + ' / ' + summaryBox);
  assert.equal(fixedSummary, firstSummary);
  assert.match(pages, /close and reopen the PDF independently[\s\S]+extract both pages[\s\S]+Recheck page 2/);
});

test('a sample phrase supplies voice evidence only for its documented audience', () => {
  const articles = section('Long-form articles', writing);
  assert.match(articles, /approved representative samples by audience and format/);
  assert.match(articles, /record a sample locator, the observed wording or structural pattern, and where it applies/);
  assert.match(articles, /check that facts came from the article sources/);
  assert.match(articles, /customer note supplies no evidence for using it in a policy notice/);
});
