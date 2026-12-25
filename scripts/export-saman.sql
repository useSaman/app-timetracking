-- Everything the time tracking that was built into Saman holds, as one JSON document.
--   psql "$SAMAN_DATABASE_URL" -qtA -f scripts/export-saman.sql > saman-time.json
SELECT json_build_object(
  'entries', coalesce((
    SELECT json_agg(json_build_object(
             'id', w.id, 'issue', b.key_prefix || '-' || c.number, 'issueId', c.id, 'workspaceId', c.workspace_id,
             'title', (SELECT c.data->>f.slug FROM fields f
                       WHERE f.workspace_id = c.workspace_id AND (f.card_type_id = c.card_type_id OR f.card_type_id IS NULL)
                         AND f.is_title AND f.deleted_at IS NULL
                       ORDER BY f.card_type_id NULLS LAST LIMIT 1),
             'minutes', w.minutes, 'note', w.comment, 'date', w.started_on,
             'userId', w.author_id, 'userName', nullif(trim(u.first_name || ' ' || u.last_name), ''),
             'createdAt', w.created_at) ORDER BY w.created_at)
      FROM worklogs w
      JOIN cards c ON c.id = w.card_id
      JOIN workspaces b ON b.id = c.workspace_id
      LEFT JOIN users u ON u.id = w.author_id), '[]'::json),
  'estimates', coalesce((
    SELECT json_agg(json_build_object('issueId', t.card_id, 'original', t.original_minutes, 'remaining', t.remaining_minutes))
      FROM card_time t), '[]'::json));
