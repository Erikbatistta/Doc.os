# DOC.OS — Relatório de Consolidação Funcional

**Data:** 23/12/2026  
**Commit-base observado:** `ade62917`  
**Escopo:** simplificação do fluxo principal, proteção da exportação, auditoria, armazenamento local persistente, Biblioteca, Histórico, backup/restauração e manutenção do processamento em lote.  
**Dados:** somente dados sintéticos nos testes automatizados. Nenhum dado pessoal real foi incluído neste documento.

## Sumário

1. [Resumo executivo](#1-resumo-executivo)
2. [Fluxo do produto e experiência](#2-fluxo-do-produto-e-experiência)
3. [Política de exportação individual](#3-política-de-exportação-individual)
4. [Auditoria e processamento em lote](#4-auditoria-e-processamento-em-lote)
5. [Armazenamento local e privacidade](#5-armazenamento-local-e-privacidade)
6. [Biblioteca de Modelos](#6-biblioteca-de-modelos)
7. [Histórico funcional](#7-histórico-funcional)
8. [Backup, restauração e limpeza](#8-backup-restauração-e-limpeza)
9. [Classificação funcional](#9-classificação-funcional)
10. [Testes e validações](#10-testes-e-validações)
11. [Falhas, riscos e limitações](#11-falhas-riscos-e-limitações)
12. [Recomendações priorizadas](#12-recomendações-priorizadas)
13. [Arquivos envolvidos](#13-arquivos-envolvidos)

## 1. Resumo executivo

A experiência principal foi organizada em torno de **Importar → Gerar → Baixar**. O Novo Documento mantém a importação da origem e do documento-base, oferece uma ação central para gerar o resultado e deixa o mapeamento técnico recolhido em uma área de revisão. A seleção de linha permanece disponível quando há vários registros.

A causa funcional mais relevante para o bloqueio individual era a combinação de pendências de auditoria com a prontidão do renderizador visual. A política agora separa a integridade do documento gerado da disponibilidade da pré-visualização: uma prévia DOCX ainda carregando não impede baixar um buffer válido; o PDF continua dependendo da renderização. Erros de processamento, arquivo ausente, nome inválido e pendências editáveis sem confirmação continuam bloqueando a exportação apropriada.

Foi implementado armazenamento persistente opcional em IndexedDB para modelos originais e artefatos de histórico. A Biblioteca passou a reutilizar arquivos reais; o Histórico distingue metadados de arquivos guardados; Configurações oferece backup ZIP versionado e limpeza seletiva. Nenhuma autenticação, servidor de arquivos ou serviço externo foi adicionado.

## 2. Fluxo do produto e experiência

### 2.1 Novo Documento

O fluxo visual principal apresenta as zonas de importação e um cartão **Gerar documento**. A ação seleciona a linha atual, executa o leitor, interpretação determinística, preenchimento e auditoria; o resultado apresenta nome, prévia, exportação e ações opcionais de salvamento. Os controles detalhados de correspondência e estrutura ficam dentro de `<details>` recolhidos inicialmente.

Referências: `src/pages/NewProcess.tsx:279-280` (ação principal e área avançada), `src/pages/NewProcess.tsx:179-210` (geração/auditoria) e `src/pages/NewProcess.tsx:298-304` (auditoria, prévia e exportação).

### 2.2 Lote

O lote mantém a importação, seleção de registros e geração com progresso. Os detalhes de pendências por registro agora ficam em um acordeão fechado até solicitação explícita. Campos protegidos não são contados como pendências editáveis no resumo do cartão. O ZIP omite documentos sem buffer e relatórios inválidos, e a interface informa essa exclusão quando existe algum registro nessa condição.

Referências: `src/pages/BatchProcess.tsx:124-165` (geração, salvamento e ZIP), `src/pages/BatchProcess.tsx:184-188` (resumo, detalhes recolhidos e exclusão visível), `src/core/engine/batchProcessor.ts:58-78` (classificação) e `src/core/engine/batchProcessor.ts:96-101` (conteúdo ZIP).

### 2.3 Tipografia, navegação e PWA

`src/phase6.css:32-100` estabelece base de 16 px, títulos e controles maiores, acordeões, áreas avançadas e ajustes responsivos. A identidade visual escura existente foi mantida. A aplicação continua usando o layout e a navegação existentes em `src/App.tsx`.

O build de produção gerou o service worker e manifesto da PWA. Isso comprova empacotamento, mas não comprova instalação, comportamento offline real, câmera ou OCR em dispositivos físicos; ver limitações abaixo. Os dados do usuário não são adicionados ao precache de assets pela lógica nova de arquivos.

## 3. Política de exportação individual

### 3.1 Condição exata

A decisão está centralizada em `evaluateIndividualExport` em `src/core/export/individualExportPolicy.ts:29-63`, consumida por `NewProcess.tsx:212-220` e aplicada aos botões de saída em `NewProcess.tsx:302-304`.

`canExport` fica falso quando `reasons.length > 0`. As razões surgem de:

1. Relatório inválido, erros de auditoria ou alerta de severidade `error`.
2. Ausência do buffer preenchido (`hasPreview === false`). A prontidão do renderizador visual já não é requisito para DOCX.
3. Nome de saída vazio.
4. Existência de pendência editável, conflito ainda não resolvido ou alerta relevante sem a confirmação consciente.

### 3.2 Condições não impeditivas isoladamente

`pendingNonProtectedFields` exclui itens marcados `protectedFixed`; quando o relatório legado não tem `anchorId`, tenta relacionar tag e mapeamentos sem ocultar uma âncora editável de mesmo rótulo (`individualExportPolicy.ts:9-20`). Dados de origem não utilizados não entram na condição. Campos protegidos intencionalmente mantidos e conflito confirmado manualmente não exigem confirmação por si sós. Avisos `PROTECTED_FIELD_AUTHORIZED` e `CONFLICTING_SOURCE_VALUES` são excluídos da lista geral quando a resolução correspondente já ocorreu (`individualExportPolicy.ts:46-59`).

Pendências editáveis não são presumidas opcionais: como não existe um contrato de obrigatoriedade confiável para todo documento, elas pedem confirmação consciente. A confirmação não remove o campo; apenas registra que o usuário revisou a pendência. Essa limitação preserva a integridade documental sem inventar quais campos seriam obrigatórios.

### 3.3 DOCX e PDF

O DOCX usa o buffer do motor. A prévia do DOCX não precisa concluir para o botão DOCX ser habilitado. A exportação PDF é diferente: continua condicionada a `previewReady` e ao elemento renderizado, pois a captura de tela pode produzir páginas incompletas se executada antes de a prévia terminar. O aviso na tela orienta o usuário quando apenas o PDF ainda não está pronto (`NewProcess.tsx:257` e `NewProcess.tsx:302`).

### 3.4 Lote

O lote não reutiliza o cadeado visual individual. Cada linha recebe `ready` ou `needs_review` com base em erro, pendências não protegidas, conflitos não confirmados e avisos relevantes (`batchProcessor.ts:61-77`). O ZIP inclui somente itens com `docxBuffer` e `auditReport.valid` (`batchProcessor.ts:96-99`). Itens com revisão, mas sem erro de integridade, permanecem disponíveis para conferência e exportação; falhas técnicas não entram silenciosamente no ZIP.

## 4. Auditoria e processamento em lote

As categorias individuais de preenchidos, dados de origem não usados, campos vazios, dados encontrados, não localizados/ambíguos e conflitos usam acordeões com estado independente. A coleção de estado começa vazia e é reiniciada quando uma nova auditoria entra, então as categorias iniciam recolhidas (`NewProcess.tsx:44`, `NewProcess.tsx:90`, `NewProcess.tsx:222-230`, `NewProcess.tsx:298`). Alertas e erros técnicos mantêm seu bloco próprio recolhido.

Campos protegidos são apresentados como informação de preservação e não como falha de preenchimento. As categorias de vazio, não localizado, ambíguo e conflito excluem âncoras protegidas (`NewProcess.tsx:225-228`); o aviso separado conta quantos campos protegidos foram mantidos (`NewProcess.tsx:299`).

Em lote, cada resultado mostra primeiro estado, nome e contagens compactas. O detalhe de auditoria começa fechado (`BatchProcess.tsx:186`). O ZIP preserva os artefatos válidos mesmo que outros registros tenham falhado. Existe teste específico para não incluir relatório inválido e outro para não classificar vazio protegido como revisão (`src/core/__tests__/batchProcessor.test.ts`).

## 5. Armazenamento local e privacidade

`src/core/storage/localArchiveStorage.ts` cria IndexedDB `docos-local-archive`, versão 1, com stores `templates` e `historyArtifacts`; artefatos têm índice por `historyId`. Os arquivos são guardados como `Blob`. A gravação espera conclusão da transação antes de resolver, e indisponibilidade de IndexedDB, bloqueio de atualização e falhas de transação produzem erro ao chamador.

O armazenamento contempla:

- Arquivo original e metadados do modelo, com eventual `mappingId`.
- Documento gerado, ZIP e texto de auditoria que o usuário optou por guardar no Histórico.
- Renomeação, duplicação e exclusão de modelos; busca por arquivo; exclusão de artefatos por registro e limpeza por store.
- Estimativa do uso total do origin do navegador e estado de persistência concedida pelo navegador.

Preferências, mapeamentos e metadados de histórico continuam no LocalStorage, preservando a estrutura existente. A gravação de documentos não é automática: as ações perguntam confirmação antes de salvar. A limpeza seletiva não usa `localStorage.clear()` e remove somente chaves conhecidas pelo DOC.OS.

`historyStorage.record` deixou de truncar silenciosamente a lista em 250 itens (`src/core/storage/historyStorage.ts`). Isso evita perder metadados de execuções mais antigas. O LocalStorage continua sujeito à quota do navegador; erros são propagados para as telas que gravam os registros.

## 6. Biblioteca de Modelos

`src/pages/Library.tsx` importa arquivos completos após validar a leitura por `readTemplateFile`; arquivo DOC binário legado permanece recusado pelo leitor real, sem falsa promessa. Modelos salvos mantêm o Blob original, podem ser usados no modo individual ou lote, baixados, renomeados, duplicados e excluídos.

Ao escolher um modelo, o componente lê o Blob real e o injeta no módulo escolhido. O mapeamento associado é carregado do armazenamento local existente e passa pela interpretação/revalidação contra os arquivos atuais. Mapeamentos antigos que não possuem Blob são listados separadamente e não são apresentados como modelos completos.

“Salvar como modelo” armazena `document.file` original, não `previewBlob` preenchido (`NewProcess.tsx:150-169`). O modelo pode ficar sem mapeamento associado quando nenhum vínculo salvo existe. No momento em que um modelo precisa de novo mapeamento, a interface continua permitindo revisão.

## 7. Histórico funcional

Cada processamento continua criando metadados no `historyStorage`; os arquivos só são adicionados após ação explícita. Documento individual guardado recebe seu texto de auditoria associado (`NewProcess.tsx:171-181`). Lote permite salvar documentos válidos individualmente e o ZIP junto do relatório consolidado (`BatchProcess.tsx:138-158`).

`src/pages/History.tsx` exibe estados diferentes: **Arquivo salvo localmente** e **Somente metadados**. Só artefatos encontrados no IndexedDB expõem visualizar, baixar novamente e relatório. Visualização DOCX usa `DocumentPreview`; TXT e RTF carregam conteúdo do Blob salvo localmente e RTF passa por `visibleRtf`. Exclusão remove o artefato local e/ou metadados após confirmação. Downloads já feitos no sistema operacional não são removidos pela aplicação.

## 8. Backup, restauração e limpeza

### 8.1 Backup

`src/core/storage/backupStorage.ts` gera ZIP com `manifest.json`, formato `docos-local-backup`, versão 1 e referências a arquivos binários. A seleção permite modelos, documentos/relatórios, mapeamentos, histórico e configurações. Incluir documentos também inclui metadados de histórico necessários às referências. Os documentos são desmarcados por padrão na tela, e a exportação pede confirmação porque podem conter dados pessoais.

### 8.2 Restauração

O leitor testa integridade CRC do ZIP, presença/JSON do manifesto, formato/versão, seleções booleanas, referências e caminhos permitidos, metadados básicos e preferências. A tela confirma o conteúdo antes de restaurar, cria IDs novos para mapeamentos e histórico e remapeia associações de modelo/artefato. Registros existentes não são sobrescritos intencionalmente.

### 8.3 Limpeza

Configurações permite selecionar modelos, arquivos salvos, mapeamentos, histórico e preferências. A ação mostra as categorias e pede confirmação. Remover metadados/documentos locais não apaga arquivos que já foram baixados pelo navegador.

O backup não é uma transação atômica entre IndexedDB e LocalStorage. Se uma das gravações em restauração falhar após outra camada confirmar, o usuário recebe aviso de falha, mas pode existir restauração parcial; é necessário revisar o estado antes de repetir. Essa é uma limitação identificada, não ocultada.

## 9. Classificação funcional

| Área | Estado atual | Evidência / limite |
|---|---|---|
| Importar origem e documento | Implementada | Leitores existentes; interface preserva arquivos em memória e permite substituição. |
| Gerar individual | Implementada | Botão principal executa preenchimento e auditoria. |
| Exportar DOCX individual | Implementada e coberta por teste de política | Buffer disponível libera download mesmo antes de terminar a prévia visual; erro real continua bloqueando. |
| Exportar PDF individual | Implementada, depende de prévia | Renderização DOM deve estar pronta antes da captura PDF. |
| Revisar pendências individuais | Implementada | A confirmação consciente continua necessária para pendências não protegidas; obrigatoriedade não é inferida. |
| Auditoria individual compacta | Implementada | Acordeões fechados por padrão e categorias independentes. |
| Gerar lote e ZIP | Implementada e coberta por testes | Erros de integridade excluídos do ZIP; arquivos válidos seguem disponíveis. |
| Detalhe de auditoria do lote | Implementada | Acordeão por documento, fechado por padrão. |
| IndexedDB de modelos e artefatos | Implementada no código; integração real pendente | API e transações implementadas; navegador não foi conduzido nesta sessão. |
| Biblioteca de Modelos | Implementada no código; integração real pendente | Importa/valida Blob original, reutiliza, baixa, renomeia, duplica e exclui. |
| Histórico | Implementado no código; integração real pendente | Distingue metadados/arquivo e expõe ações somente para Blob encontrado. |
| Backup e restauração | Implementado no código; cobertura automatizada parcial | ZIP e manifesto são testados; casos com IndexedDB real e restauração integrada precisam de navegador. |
| Limpeza seletiva | Implementada no código; integração real pendente | Sem `localStorage.clear()` na busca do código; execução real de exclusão não foi feita. |
| PWA/offline, câmera e OCR | Preservados; não validados nesta tarefa | Build gerou service worker; sem execução em browser/dispositivo. |
| Responsividade e navegação visual | CSS/build preservados; validação manual pendente | Não há navegador/Playwright disponível nesta sessão. |

## 10. Testes e validações

### Automatizados

- `npm.cmd run test`: **4 arquivos de teste passaram; 39 testes passaram**. Inclui política de exportação individual, batch processor, ZIP e validação estrutural de backup com dados sintéticos.
- `npm.cmd run build`: **passou** (`tsc -b` e Vite). Foram transformados 2.233 módulos; PWA gerou service worker e 80 entradas de precache, aproximadamente 53,9 MB.

### Não realizados

- Não houve teste de navegador real para download DOCX/PDF, clique/expansão de acordeões, IndexedDB após reload, importação/restauração de ZIP em navegador, responsividade em dimensões físicas, câmera ou OCR.
- Não há dependência de browser automation nem IndexedDB shim no projeto, e as ferramentas desta sessão não disponibilizaram um navegador. O build e os testes unitários não substituem essa verificação.
- A cobertura de backup automatizada valida criação/leitura de arquivo sintético, arquivo inválido e manifesto inválido; não simula falhas de quota nem o fluxo de restauração cruzando as duas storages.

## 11. Falhas, riscos e limitações

1. **Obrigatoriedade documental sem metadados confiáveis.** Toda âncora editável vazia permanece revisão consciente. Um modelo com campos opcionais pode, portanto, mostrar confirmação; isso evita inferir regra contratual.
2. **Atomicidade de restauração.** IndexedDB e LocalStorage não compartilham transação; uma falha pode deixar parte dos registros importada. O erro indica conferência antes de repetir.
3. **Quota e retenção controladas pelo navegador.** A estimativa apresentada é de todo o origin, não exclusiva do DOC.OS; o navegador pode remover dados locais ou negar escrita. Não foi testado comportamento de quota cheia.
4. **Sem garantia de persistência concedida.** O estado exibido depende de `navigator.storage.persisted`; o DOC.OS não consegue garantir retenção após remoção de dados do site, mudança de perfil/domínio ou política do navegador.
5. **Sem validação visual/manual nesta execução.** O comportamento real de download e IndexedDB exige teste local em navegador; nenhum resultado manual é alegado.
6. **Limite do formato antigo.** DOC binário não é preenchido; o leitor deve continuar emitindo erro técnico, enquanto DOCX/TXT/RTF passam pela leitura implementada.
7. **Tamanho de assets PWA.** O build atual precacheia cerca de 53,9 MB e inclui chunks maiores de PDF/scanner. Não contém dados pessoais, mas instalação/offline em conexões e dispositivos limitados deve ser avaliada; o build por si só não justifica prometer offline integral.
8. **Prévia PDF.** A exportação usa renderização visual/rasterizada, podendo diferir do Word. DOCX permanece a saída editável original.

## 12. Recomendações priorizadas

| Prioridade | Próxima ação | Motivo |
|---|---|---|
| P0 | Executar roteiro de browser em Chrome/Edge: gerar DOCX sintético com pendência, baixar antes da prévia terminar, confirmar pendência, renderizar PDF e conferir bytes/arquivo | Confirma o comportamento final de exportação e evita confundir estado da prévia com validade do DOCX. |
| P0 | Testar IndexedDB persistindo e recuperando modelo/artefato após reload; testar erro de quota/indisponibilidade | A persistência e as mensagens de falha ainda não tiveram validação de browser. |
| P1 | Executar importação e restauração de backup com modelos, mapeamentos, histórico e documentos; interromper em falha e verificar recuperação | Mapeia a limitação de atomicidade cross-storage e orienta rollback/reconciliação futura. |
| P1 | Verificar em mobile/tablet a navegação, accordion, Biblioteca/Histórico e câmera/PWA | Requisito responsivo e preservação de scanner precisam de navegador/dispositivo real. |
| P2 | Avaliar se metadados explícitos de campos obrigatórios podem ser adicionados ao perfil sem contaminar documentos arbitrários | Reduz confirmações em campos opcionais sem adivinhar obrigatoriedade. |
| P2 | Revisar o precache PWA e mover recursos pesados para estratégia sob demanda somente após medir o caso offline esperado | Reduz custo de instalação sem enfraquecer OCR/PDF offline. |

## 13. Arquivos envolvidos

### Experiência e páginas

- `src/App.tsx` — injeta modelo salvo no módulo de destino.
- `src/pages/NewProcess.tsx` — fluxo principal, geração, auditoria, revisão, exportação, ações opcionais de modelo/histórico.
- `src/pages/BatchProcess.tsx` — importação do modelo, lote, ZIP, detalhe auditável e persistência opcional.
- `src/pages/Library.tsx` — modelos completos e mapeamentos antigos.
- `src/pages/History.tsx` — metadados, arquivos guardados, prévia, download e exclusão.
- `src/pages/Settings.tsx` — preferências, backup/restauração, armazenamento e limpeza seletiva.
- `src/phase3.css`, `src/phase6.css` — ajustes visuais/responsivos e tipografia.

### Núcleo, storage e testes

- `src/core/export/individualExportPolicy.ts` — regra de elegibilidade individual.
- `src/core/engine/batchProcessor.ts` — classificação por linha e pacote ZIP íntegro.
- `src/core/storage/localArchiveStorage.ts` — IndexedDB de modelos e artefatos.
- `src/core/storage/backupStorage.ts` — formato/validação do backup ZIP.
- `src/core/storage/historyStorage.ts`, `src/core/storage/mappingStorage.ts`, `src/core/types/index.ts` — preservação/migração não destrutiva dos metadados e contratos de armazenamento.
- `src/core/audit/auditEngine.ts` — auditoria existente e integração com persistência/report.
- `src/core/__tests__/individualExportPolicy.test.ts`, `src/core/__tests__/batchProcessor.test.ts`, `src/core/__tests__/backupStorage.test.ts` — regressões e validação de backup.

Não foi realizado commit, push ou deploy.
