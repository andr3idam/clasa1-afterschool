INSERT INTO stack_sources(stack_name, environment_id, source_type, compose_path, env_path)
VALUES('clasa1', 1, 'internal', '/app/data/stacks/clasa1/compose.yaml', '/app/data/stacks/clasa1/.env');
SELECT id, stack_name, environment_id, source_type, compose_path FROM stack_sources WHERE stack_name = 'clasa1';
