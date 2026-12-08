import { Briefcase, Code, GraduationCap, Globe, Mail, MapPin, Phone, type LucideIcon } from "lucide-react";
import {
  CONTACT_SEPARATOR,
  type ContactKind,
  contactKind,
} from "@/shared/lib/resumes/preview";

import { DocumentInline, DocumentSheet, DocumentUnit, type DocumentUnitProps } from "@/shared/ui/document-sheet";

const CONTACT_ICON: Record<ContactKind, LucideIcon> = {
  mail: Mail,
  phone: Phone,
  location: MapPin,
  linkedin: Briefcase,
  github: Code,
  scholar: GraduationCap,
  web: Globe,
};

function ContactLine({ text }: { text: string }) {
  const items = text.split(CONTACT_SEPARATOR);
  return (
    <>
      {items.map((item, i) => {
        const kind = contactKind(item);
        const Icon = kind ? CONTACT_ICON[kind] : null;
        return (
          <span key={i} className="resume-contact-item">
            {i > 0 && <span className="resume-contact-sep">{"|"}</span>}
            {Icon && <Icon className="resume-contact-icon" data-kind={kind} aria-hidden="true" />}
            <DocumentInline text={item.trim()} />
          </span>
        );
      })}
    </>
  );
}

function Unit({ unit, register }: DocumentUnitProps) {
  const classes = [`resume-block--${unit.kind}`];
  if ((unit.kind === "list-item" || unit.kind === "ordered-list-item") && !unit.first) classes.push("resume-block--list-cont");
  const contact = "contact" in unit && unit.contact;
  if (contact) classes.push("resume-block--contact");
  return <DocumentUnit unit={unit} register={register} className={classes.join(" ")}
    content={contact ? <ContactLine text={unit.text} /> : undefined} />;
}

export function ResumeSheet({ text }: { text: string }) {
  return (
    <DocumentSheet text={text} label="Resume preview" sheetClass="resume-sheet"
      Unit={Unit} />
  );
}
