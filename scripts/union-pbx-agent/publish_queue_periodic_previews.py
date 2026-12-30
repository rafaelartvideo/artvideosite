#!/usr/bin/env python3
"""Publicacao manual das previas de avisos; somente leitura para o Asterisk.

Normalmente NAO e preciso rodar: o agente atualizado publica sozinho as previas que a telefonia usa.
Este utilitario fica para recuperacao.

  (sem --profile)            central principal desta VPS (agent.json).
  --profile <organizacao>    resolve sozinho se a organizacao e a principal ou um perfil isolado.
  --standard                 publica a amostra PADRAO da Union (compartilhada por todas as empresas).
                             O servidor so aceita a chave da organizacao operadora da plataforma.
  sem --standard             publica as previas dos avisos da propria organizacao.
"""
import argparse
import json
import sys

sys.path.insert(0, '/opt/union-pbx-agent')
import agent
import audio_catalog


def publish(profile, standard=False):
    agent.require_root()
    if profile:
        agent.select_organization(profile)
    config = json.loads(agent.AGENT_CONFIG.read_text())
    agent.validate_profile_config(config)
    defaults = audio_catalog.catalog_defaults(agent)
    for key, (_source, raw) in audio_catalog.preview_assets(config['organization_id'], defaults).items():
        if key.startswith('standard_') is not standard:
            continue
        audio_catalog.publish_preview(agent, config, key, raw)
        print('Previa ' + key.replace('_', ' ') + ': publicada', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--profile')
    parser.add_argument('--standard', action='store_true')
    args = parser.parse_args()
    try:
        publish(args.profile, args.standard)
    except Exception as exc:
        print('Erro: ' + str(exc), file=sys.stderr)
        sys.exit(1)
