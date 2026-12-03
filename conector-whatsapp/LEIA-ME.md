# Conector do WhatsApp do Prumo

Lê as conversas individuais do número pessoal (WhatsApp Business) como um "aparelho conectado" e manda para o Prumo:
mensagem que chegou vira "Responder"; quando você responde pelo celular, a pendência dá baixa sozinha.
Só lê. Não manda nada para ninguém. Grupos e status ficam de fora.

## Onde roda
Servidor grátis da Oracle Cloud (Always Free), Ubuntu, ligado 24h.

## Instalar (uma vez)
    git clone -b conector-whatsapp https://github.com/juliocoser-code/prumo.git
    cd prumo/conector-whatsapp
    bash instalar.sh        # cria o .env
    nano .env               # preencher chave e número
    bash instalar.sh        # conecta e liga o serviço

## O que o servidor do Prumo precisa ter
Rota `POST /prumo-api/ingest/whatsapp` (cabeçalho `x-prumo-key`), corpo `{ "events": [...] }`,
no mesmo formato de evento do `shared/inbox.js` → `applyEvents`. Ignorar `messageId` repetido.

## Cuidados
- A pasta `sessao/` é o login do seu WhatsApp. Fica só no servidor, nunca no GitHub (o repositório é público).
- Se desconectar o aparelho pelo celular, apague `sessao/` e rode `node conector.mjs` de novo.
- Conexão não oficial: risco baixo só lendo, mas existe risco de a Meta bloquear o número.
