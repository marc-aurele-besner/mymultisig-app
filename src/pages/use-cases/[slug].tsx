import React from 'react'
import type { GetStaticPaths, GetStaticProps } from 'next'

import ArticlePage from '../../components/docs/ArticlePage'
import { articlePageProps, slugsUnder, type ArticlePageData } from '../../content'

const Page: React.FC<ArticlePageData> = ({ article, related }) => <ArticlePage article={article} related={related} />

export const getStaticPaths: GetStaticPaths = async () => ({
  paths: slugsUnder('/use-cases').map((slug) => ({ params: { slug } })),
  fallback: false
})

export const getStaticProps: GetStaticProps<ArticlePageData> = async ({ params }) => ({
  props: articlePageProps(`/use-cases/${String(params?.slug)}`)
})

export default Page
