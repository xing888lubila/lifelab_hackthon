"""Ground the companion's navigation help in the submitted view and this user's records."""
import re

from .companion_guide import feature_guide, guide_for_page, product_intro

IDENTITY = '我是奶龙，人生实验室里的 AI 随航伙伴。你可以找我聊聊最近的想法，也可以把卡住的一步拿出来，我们一起想办法。'

PAGE_VIEWS = {
    'home': {'compose'},
    'archive': {'all', 'running', 'finished'},
    'retrieval': {'loading', 'load_error', 'running', 'awaiting_input', 'finished', 'empty', 'unavailable', 'cancelled', 'failed', 'trace', 'evidence'},
    'galaxy': {'select', 'compare', 'switch', 'switch_compare', 'planning', 'clarification', 'failed', 'trace', 'evidence', 'transfer'},
    'mission': {'current_stage', 'stage_preview', 'paused', 'completed', 'ended', 'revision', 'revision_confirm', 'experience', 'trace', 'evidence', 'transfer'},
    'growth': {'skills'},
    'flight_log': {'versions', 'version_detail'},
}


def viewed_page(raw, path, store):
    if not raw or raw.get('page') not in PAGE_VIEWS:
        return {}
    page = raw['page']
    result = {'page': page}
    if raw.get('view') in PAGE_VIEWS[page]:
        result['view'] = raw['view']
    source_id = raw.get('retrieval_run_id')
    if page == 'retrieval' and source_id and path.get('owner_id'):
        # Only the status is needed. Bind ownership in the read itself, including personal chats.
        with store.connection() as db:
            row = db.execute("SELECT json_extract(data,'$.status') FROM runs WHERE id=? AND json_extract(data,'$.owner_id')=?",
                             (source_id, path['owner_id'])).fetchone()
        if row:
            result['retrieval_status'] = row[0]
    if source_id and source_id != path.get('retrieval_run_id'):
        return result
    if page == 'galaxy' and raw.get('candidate_id'):
        candidate = next((item for item in path.get('candidates', []) if item['id'] == raw['candidate_id']), None)
        if candidate:
            result['previewed_candidate'] = {k: candidate[k] for k in ('title', 'goal', 'approach', 'effort', 'first_action') if k in candidate}
    if page == 'mission' and raw.get('viewed_stage_id') and source_id:
        plan = path.get('plan')
        if plan and raw.get('plan_version') == plan['version'] == path['version']:
            selected = path.get('selection') or {}
            candidate_id = plan.get('candidate_id') or (selected.get('candidate_id') if selected.get('route_id') == plan.get('route_id') else None)
            if raw.get('candidate_id') and raw['candidate_id'] != candidate_id:
                return result
            stage = next((s for s in plan['stages'] if s['id'] == raw['viewed_stage_id']), None)
            if stage:
                result['viewed_stage'] = {k: stage[k] for k in ('title', 'objective', 'completion_criteria')}
    if page == 'flight_log' and result.get('view') == 'version_detail':
        version = next((item for item in path.get('versions', []) if item['version'] == raw.get('plan_version')), None)
        if version:
            result['viewed_version'] = {k: version[k] for k in ('version', 'title', 'reason') if k in version}
    return result


_FEATURE_QUESTION = re.compile(
    r'(?:(?:怎么|如何|怎样|在哪儿|在哪里|在哪)(?:可以|能)?(?:找到|打开|进入|使用|查看|重看|设置)?(?P<after>.+?)'
    r'|(?P<before>.+?)(?:的入口)?(?:在哪里|在哪儿|在哪|怎么用|如何使用|怎么打开|怎么查看|怎么设置|怎么操作))'
)


def direct_guide(text, page):
    """Match single-purpose help queries; mixed questions keep the complete model conversation."""
    question = text.strip().rstrip('？?！!。').rstrip()
    if question.endswith(('呢', '呀', '啊')):
        question = question[:-1].rstrip()
    if not question or len(question) > 64:
        return None
    question = re.sub(r'^(?:奶龙[，,、]?\s*)?(?:请问一下|请问|请告诉我)?\s*', '', question)
    if re.fullmatch(r'(?:你是谁|你叫什么(?:名字)?|你是奶龙吗|你是(?:什么|哪位)伙伴|介绍一下你自己|介绍一下自己|做个自我介绍)', question):
        return IDENTITY
    if re.fullmatch(r'(?:你(?:都)?(?:能|会)做什么|你能帮我做什么|你有哪些功能|(?:人生实验室|这个(?:产品|网站|平台|应用))(?:是什么|怎么用|有什么用|是(?:做|干)什么的|(?:都)?有(?:哪些|什么)功能|能做什么)|介绍一下人生实验室)', question):
        return product_intro()
    if re.fullmatch(r'(?:这(?:个页面|一页|页)|当前页(?:面)?|这里)(?:是什么页面|(?:要|该|应该)?怎么用|(?:要|该|应该)?怎么操作|可以做什么|能做什么|有哪些功能)|我(?:现在)?在哪个页面|我(?:现在)?在(?:什么|哪个)页面|这个页面下一步点哪里', question):
        return guide_for_page(page)
    match = _FEATURE_QUESTION.fullmatch(question)
    if match:
        return feature_guide(match['after'] or match['before'])
    return None
