import type { Language } from "../../utils/translations";
import type { UserProfile } from "../../types";
import type { EntityNotesStore } from "../../utils/useEntityNotes";
import { EntityNotes } from "./EntityNotes";

/** The project card's Notes tab (or, in the drawer, its Notes section): the project's notes, scrolling on their own. */
export const ProjectNotesSection = ({
  projectId,
  language,
  author,
  users = [],
  canEdit,
  canDelete,
  store,
}: {
  projectId: string;
  language: Language;
  author?: string;
  users?: UserProfile[];
  canEdit: boolean;
  canDelete: boolean;
  /** The project's notes, held by the project view so its timeline shows the same list. */
  store: EntityNotesStore;
}) => (
  <div className="flex-1 ws-lg:overflow-y-auto ws-lg:pr-1 animate-in fade-in duration-150">
    <EntityNotes
      entityType="project"
      entityId={projectId}
      language={language}
      author={author}
      users={users}
      canEdit={canEdit}
      canDelete={canDelete}
      store={store}
    />
  </div>
);
