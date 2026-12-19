-- Defense in depth: a row's owner must match the owner of the conversation it
-- references, so a crafted conversation_id can never attach data to another
-- user's conversation even if an application check were missed.

CREATE OR REPLACE FUNCTION enforce_conversation_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid;
BEGIN
  IF NEW.conversation_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT user_id INTO owner FROM conversations WHERE id = NEW.conversation_id;
  IF owner IS NULL OR owner <> NEW.user_id THEN
    RAISE EXCEPTION 'conversation_owner_mismatch' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER messages_owner_check BEFORE INSERT OR UPDATE OF conversation_id, user_id ON messages
  FOR EACH ROW EXECUTE FUNCTION enforce_conversation_owner();
CREATE TRIGGER files_owner_check BEFORE INSERT OR UPDATE OF conversation_id, user_id ON files
  FOR EACH ROW EXECUTE FUNCTION enforce_conversation_owner();

-- Only one default chat model.
CREATE UNIQUE INDEX models_single_default ON models ((true)) WHERE is_default AND kind = 'chat';
