# Permissões

O motor fica em `src/core/permissions.ts` e é chamado antes de cada ferramenta por
`src/core/tool-runner.ts`. Ele responde `allow`, `ask` ou `deny`, sempre com um
motivo legível.

## Modos

| Modo | Leitura | Edições | Comandos | Rede |
| --- | --- | --- | --- | --- |
| `plan` | allow | deny | deny | deny |
| `ask` | allow | ask | ask | ask |
| `accept-edits` | allow | allow | ask | ask |
| `yolo` | allow | allow | allow | allow |

Mude com `--mode`, `--yolo`, `/permissions <modo>`, `/plan` ou
`NEXUSCODE_PERMISSION_MODE`. O modo é persistido no config quando alterado por
comando (não por flag).

## Regras

Formato: `Ferramenta` ou `Ferramenta(glob)`, avaliadas por
`parseRule`/`ruleMatches`:

```
Bash(git status)        # só esse comando
Bash(npm *)             # qualquer comando que comece com "npm "
Edit(src/**)            # qualquer arquivo dentro de src/
Read(.env)              # um arquivo específico
WebFetch                 # a ferramenta inteira
```

- Uma regra em `allow` libera sem perguntar.
- Uma regra em `deny` bloqueia sempre — o modelo recebe uma negativa e a instrução
  de não insistir.
- `deny` tem precedência sobre `allow`.

O botão `a` do diálogo grava a sugestão mais estreita (ex.: `Bash(npm *)`) em
`permissions.allow` e salva o config na hora.

## Comandos perigosos

`dangerousCommand()` reconhece padrões como:

- `rm -rf /`, `~`, `.`, `*`
- `mkfs.*`, `dd if=`, `format C:`
- `shutdown`, `reboot`, `reg delete`
- `git push --force`
- `curl … | sh`
- `chmod -R 777`

Nesses casos o diálogo mostra `⚠` em vermelho com o motivo, e o registro fica no
transcript. Em `yolo`, roda mesmo assim — por isso o modo é explícito.

## Fora do terminal interativo

No modo `-p`, não há como perguntar: pedidos que retornariam `ask` são negados com
uma mensagem que orienta o modelo a mudar de abordagem. Use `--yolo` ou
`accept-edits` em CI quando a negação for indesejada.

## Auditoria

Toda chamada aparece no transcript com nome, assunto, duração e status. `/export`
grava o transcript em Markdown, incluindo quais ferramentas foram negadas.
