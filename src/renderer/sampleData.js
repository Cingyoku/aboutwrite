// 示例作品数据：一篇含章节、人物关系与时间轴的样例文章，用于新用户快速了解各项功能
import { uid, FACTION_COLORS } from './store'

const para = (text) => `<p>${text}</p>` // nosemgrep: html-in-template-string

export function buildSampleData() {
  const doc1 = {
    id: uid(),
    type: 'doc',
    title: '第一章 · 初雪',
    content:
      para('暮色四合时，长京城落了今冬第一场雪。沈观澜立在城楼上，望着远处连绵的驿道出神。') +
      para('「大人，边关急报。」亲兵递上书信，火漆封印上还沾着雪水。') +
      para('她拆开信纸，指尖微微一顿——北境三镇，一夜易主。') +
      para('「传令下去，」她把信收进袖中，声音很轻，「点齐玄甲营，卯时出发。」')
  }
  const doc2 = {
    id: uid(),
    type: 'doc',
    title: '第二章 · 夜谈',
    content:
      para('驿馆的灯芯爆了个火花，陆云舟把烤热的酒盏推到沈观澜面前。') +
      para('「三镇守将都是你父亲旧部，」他压低声音，「若真是通敌，牵连的就不止北境了。」') +
      para('沈观澜没有接话。窗外雪声簌簌，她想起十年前那个同样落雪的夜晚。')
  }

  const fCourt = { id: uid(), name: '朝廷', desc: '以长京为核心的官家势力，明面上掌管天下兵马。', color: FACTION_COLORS[3] }
  const fJianghu = { id: uid(), name: '江湖', desc: '游侠与门派组成的松散势力，行事只凭恩义。', color: FACTION_COLORS[2] }
  const fEnemy = { id: uid(), name: '北狄', desc: '北境之外的铁骑联盟，来去如风。', color: FACTION_COLORS[0] }

  const pShen = {
    id: uid(),
    name: '沈观澜',
    note: '女主角',
    bio: '镇北侯府独女，二十岁袭爵。性子外冷内热，善用一杆银枪。',
    factionIds: [fCourt.id, fJianghu.id],
    factionId: fCourt.id,
    x: 200,
    y: 140
  }
  const pLu = {
    id: uid(),
    name: '陆云舟',
    note: '男主角',
    bio: '游历四方的谋士，出身江湖，因旧恩追随沈观澜。',
    factionIds: [fJianghu.id, fCourt.id],
    factionId: fJianghu.id,
    x: 420,
    y: 120
  }
  const pOld = {
    id: uid(),
    name: '沈老侯爷',
    note: '',
    bio: '沈观澜之父，十年前战死于北境，死因成谜。',
    factionIds: [fCourt.id],
    factionId: fCourt.id,
    x: 140,
    y: 300
  }
  const pKhagan = {
    id: uid(),
    name: '赫连铁木',
    note: '反派',
    bio: '北狄可汗，用兵狠辣，对长京志在必得。',
    factionIds: [fEnemy.id],
    factionId: fEnemy.id,
    x: 500,
    y: 320
  }
  const pSpy = {
    id: uid(),
    name: '青雀',
    note: '',
    bio: '潜伏在长京的细作，真实身份不明。',
    factionIds: [fEnemy.id, fJianghu.id],
    factionId: fEnemy.id,
    x: 320,
    y: 240
  }

  const relations = {
    id: uid(),
    type: 'relations',
    title: '主要人物关系',
    factions: [fCourt, fJianghu, fEnemy],
    persons: [pShen, pLu, pOld, pKhagan, pSpy],
    edges: [
      { id: uid(), from: pShen.id, to: pLu.id, label: '主臣 · 知己' },
      { id: uid(), from: pShen.id, to: pOld.id, label: '父女' },
      { id: uid(), from: pOld.id, to: pKhagan.id, label: '宿敌' },
      { id: uid(), from: pSpy.id, to: pKhagan.id, label: '受命于' },
      { id: uid(), from: pSpy.id, to: pShen.id, label: '暗中监视' }
    ]
  }

  const timeline = {
    id: uid(),
    type: 'timeline',
    title: '主线时间轴',
    segments: [
      {
        id: uid(),
        time: '十年前 · 冬',
        event: '沈老侯爷战死北境',
        desc: '三镇失守之夜，老侯爷力战而亡，朝堂对此讳莫如深。',
        descHidden: false,
        docLinks: [],
        personLinks: [
          { relationsId: relations.id, personId: pOld.id },
          { relationsId: relations.id, personId: pKhagan.id }
        ]
      },
      {
        id: uid(),
        time: '今冬 · 第一日',
        event: '初雪落长京',
        desc: '沈观澜接边关急报：北境三镇一夜易主。',
        descHidden: false,
        docLinks: [doc1.id],
        personLinks: [{ relationsId: relations.id, personId: pShen.id }]
      },
      {
        id: uid(),
        time: '今冬 · 第二日',
        event: '玄甲营开拔',
        desc: '沈观澜亲率玄甲营北上，陆云舟随军参画。',
        descHidden: false,
        docLinks: [doc1.id, doc2.id],
        personLinks: [
          { relationsId: relations.id, personId: pShen.id },
          { relationsId: relations.id, personId: pLu.id }
        ]
      },
      {
        id: uid(),
        time: '今冬 · 第三日',
        event: '驿馆夜谈',
        desc: '陆云舟提醒守将皆旧部之事，牵出十年前的旧案。',
        descHidden: false,
        docLinks: [doc2.id],
        personLinks: [
          { relationsId: relations.id, personId: pLu.id },
          { relationsId: relations.id, personId: pSpy.id }
        ]
      }
    ]
  }

  return {
    id: uid(),
    title: '示例 · 长京风雪录',
    content: para('这是一个关于边关、旧案与守护的故事大纲。可在此记录整部作品的母任务设定。'),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    docFormat: { indent: true, fontSize: 16 },
    children: [doc1, doc2, relations, timeline]
  }
}
