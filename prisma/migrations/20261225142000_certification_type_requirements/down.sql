-- Reverses 20261225142000_certification_type_requirements (docs/design/data/certification.md 9.3):
-- the grants, the triggers, the tables (children before parents), then the column. Every seller
-- guide and requirement is lost; the type revisions themselves stay.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE SELECT, INSERT ON TABLE "certification"."type_requirement_choice_labels" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "certification"."type_requirement_choices" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "certification"."type_requirement_texts" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "certification"."type_requirements" FROM "mondapac_app";
DROP TRIGGER "type_requirement_choice_labels_revision_open" ON "certification"."type_requirement_choice_labels";
DROP TRIGGER "type_requirement_choice_labels_no_truncate" ON "certification"."type_requirement_choice_labels";
DROP TRIGGER "type_requirement_choice_labels_no_update_delete" ON "certification"."type_requirement_choice_labels";
DROP TRIGGER "type_requirement_choices_revision_open" ON "certification"."type_requirement_choices";
DROP TRIGGER "type_requirement_choices_no_truncate" ON "certification"."type_requirement_choices";
DROP TRIGGER "type_requirement_choices_no_update_delete" ON "certification"."type_requirement_choices";
DROP TRIGGER "type_requirement_texts_revision_open" ON "certification"."type_requirement_texts";
DROP TRIGGER "type_requirement_texts_no_truncate" ON "certification"."type_requirement_texts";
DROP TRIGGER "type_requirement_texts_no_update_delete" ON "certification"."type_requirement_texts";
DROP TRIGGER "type_requirements_revision_open" ON "certification"."type_requirements";
DROP TRIGGER "type_requirements_no_truncate" ON "certification"."type_requirements";
DROP TRIGGER "type_requirements_no_update_delete" ON "certification"."type_requirements";
DROP TABLE "certification"."type_requirement_choice_labels";
DROP TABLE "certification"."type_requirement_choices";
DROP TABLE "certification"."type_requirement_texts";
DROP TABLE "certification"."type_requirements";
ALTER TABLE "certification"."type_revision_texts" DROP CONSTRAINT "type_revision_texts_seller_guide_check";
ALTER TABLE "certification"."type_revision_texts" DROP COLUMN "seller_guide";
