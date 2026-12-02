"use client";

import type { ReactNode } from "react";
import { DocumentTable, type DocumentColumn } from "@/shared/ui/document-table";
import { DocumentTrash } from "@/shared/ui/document-trash";
import { DocumentLibrary, DocumentPage, DocumentWorkspace, NoDocumentProfile } from "@/shared/ui/document-workspace";

export interface DocumentLibraryTrashConfig {
  endpoint: string;
  revision: number;
  onRestored: () => Promise<void> | void;
  errorMessage: string;
  mutedTag?: (tag: string, tags: string[]) => boolean;
}

export interface DocumentLibraryPageProps<Item extends { tag: string }> {
  title: string;
  noProfile: boolean;
  items: Item[] | null;
  filter: { query: string; filtered: Item[]; changeQuery: (value: string) => void };
  loadError?: string;
  creating: boolean;
  onCreate: () => void;
  onCancelCreate: () => void;
  createTitle: string;
  renderCreate: (onCancel: (() => void) | null) => ReactNode;
  tableLabel: string;
  columns: DocumentColumn<Item>[];
  orderedItems?: (items: Item[]) => Item[];
  tableOverlay?: (rows: Item[]) => ReactNode;
  rowHeight?: number;
  selectedTag: string | undefined;
  onSelect: (tag: string) => void;
  trash: DocumentLibraryTrashConfig;
  editing?: boolean;
  renderDetail: () => ReactNode;
}

export function DocumentLibraryPage<Item extends { tag: string }>({
  title,
  noProfile,
  items,
  filter,
  loadError,
  creating,
  onCreate,
  onCancelCreate,
  createTitle,
  renderCreate,
  tableLabel,
  columns,
  orderedItems,
  tableOverlay,
  rowHeight,
  selectedTag,
  onSelect,
  trash,
  editing,
  renderDetail,
}: DocumentLibraryPageProps<Item>) {
  if (noProfile) {
    return (
      <DocumentPage title={title}>
        <NoDocumentProfile />
      </DocumentPage>
    );
  }

  return (
    <DocumentPage title={title} editing={editing}>
      <DocumentWorkspace
        editing={editing}
        library={
          <DocumentLibrary
            items={items}
            filter={filter}
            creating={creating}
            onCreate={onCreate}
            onCancel={onCancelCreate}
            createTitle={createTitle}
            loadError={loadError}
            renderCreate={renderCreate}
            renderItems={(filtered) => (
              <DocumentTable
                label={tableLabel}
                items={orderedItems ? orderedItems(filtered) : filtered}
                columns={columns}
                selectedTag={selectedTag}
                onSelect={onSelect}
                overlay={tableOverlay}
                rowHeight={rowHeight}
              />
            )}
          >
            <DocumentTrash
              endpoint={trash.endpoint}
              revision={trash.revision}
              onRestored={trash.onRestored}
              errorMessage={trash.errorMessage}
              mutedTag={trash.mutedTag}
            />
          </DocumentLibrary>
        }
      >
        {renderDetail()}
      </DocumentWorkspace>
    </DocumentPage>
  );
}
