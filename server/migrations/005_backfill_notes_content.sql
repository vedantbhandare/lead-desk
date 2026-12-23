-- Backfill notes.content from notes.body for rows left NULL by migration 003.
-- Migration 003 already ran in production and must not be edited.
UPDATE notes SET content = body WHERE content IS NULL;
