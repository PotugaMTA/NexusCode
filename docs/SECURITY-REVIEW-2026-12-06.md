# Revisão de segurança — 6 de dezembro de 2026

## Escopo

Revisão dos launchers Windows, instalador, integração Desktop/CLI, regras de publicação e regressões de permissões, ficheiros, credenciais e pedidos de rede. Não é uma auditoria independente nem uma certificação do motor nativo de terceiros.

## Correções

- O launcher CLI resolve Node através do PATH explícito, evitando a prioridade de um `node.exe` colocado no diretório de trabalho por um projeto não confiável. O PATH continua a ser uma configuração de confiança do utilizador.
- Atalhos usam os executáveis PowerShell/choice do Windows por caminho absoluto.
- Recursos e executáveis copiados, bases de dados e credenciais locais ficam excluídos da publicação.
- A CLI principal executa o bundle NexusCode. O motor de terceiros tem um atalho separado e não é instalado pelo instalador principal.
- A prévia Electron não importa credenciais de instalações antigas nem executa o atualizador original; a depuração remota automática foi desativada.

## Verificação e limites

Regressões da CLI cobrem permissões de ferramentas/subagentes, destinos através de links, HTTPS, redirecionamentos autenticados, redação de chaves e bloqueio de endereços privados no WebFetch. O WPF passa argumentos por `ArgumentList` e envia prompts/chaves por stdin.

As chaves NexusCode continuam em ficheiros locais de texto, protegidos pelas permissões/ACLs do sistema; não há cofre criptográfico. Hooks, MCP e comandos autorizados executam com as permissões do utilizador. Os binários e dependências da prévia Electron não têm uma auditoria completa e não são distribuídos no repositório. Ver `SECURITY.md` para os limites operacionais.
