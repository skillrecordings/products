import {ImageResponse} from '@vercel/og'
import {type NextRequest} from 'next/server'
// import Balancer from 'react-wrap-balancer'

const fontRegular = fetch(
  new URL('../../public/fonts/Grenze-ExtraBold.woff', import.meta.url),
).then((res) => res.arrayBuffer())

const fontCondensed = fetch(
  new URL('../../public/fonts/Bahiana-Regular.woff', import.meta.url),
).then((res) => res.arrayBuffer())

export default async function handleCreateOgImage(req: NextRequest) {
  const fontRegularData = await fontRegular
  const fontCondensedData = await fontCondensed

  try {
    const {searchParams} = new URL(req.url)

    const title = searchParams.get('title')
    const subtitle = searchParams.get('subtitle')
    const image = searchParams.get('image')

    const OgImageTemplate = () => {
      const backgroundImage =
        'https://res.cloudinary.com/badass-courses/image/upload/v1685130321/og-images/mushrooms_andy2o.png'

      return (
        <div
          tw="flex w-full relative h-full"
          style={{backgroundColor: '#040308'}}
        >
          {image ? (
            <div
              tw="flex w-[630px] h-[630px] absolute right-0 top-0"
              style={{
                backgroundImage: `url(${image})`,
                backgroundPosition: 'right 50px',
                backgroundRepeat: 'no-repeat',
                backgroundSize: '100% 100%',
              }}
            />
          ) : (
            <div tw="flex w-80 absolute top-20 right-8">
              <img src={backgroundImage} alt="" tw="flex w-full" />
            </div>
          )}
          <div tw="pl-8 pt-20 flex flex-col relative">
            <div tw={`flex items-center ${image ? '' : 'ml-48'}`}>
              <img
                src="https://res.cloudinary.com/badass-courses/image/upload/v1684983712/og-images/skull_2x_pk3ph8.png"
                alt="badass logo"
                tw="flex h-[128px] w-[128px]"
              />
              <div tw="flex items-baseline">
                <div tw="text-[3.75rem] text-white leading-none">Badass</div>
                <div
                  tw="text-[33px] text-[#FDB854] leading-[1.1]"
                  style={{fontFamily: 'Bahiana'}}
                >
                  .DEV
                </div>
              </div>
            </div>
            <div
              tw={`flex flex-col ${
                image ? 'items-start w-[500px]' : 'items-center w-[880px]'
              }`}
            >
              {title && (
                <h2
                  tw={`leading-none text-white ${
                    image ? 'text-[3.75rem]' : 'text-[5.6rem]'
                  }`}
                  style={{
                    fontFamily: 'Grenze',
                  }}
                >
                  {title}
                  {/* <Balancer>{decodeURI(title)}</Balancer> */}
                </h2>
              )}
              {subtitle && (
                <h3
                  tw="text-[2.9rem] text-[#FDB854] tracking-wide"
                  style={{fontFamily: 'Bahiana'}}
                >
                  {subtitle}
                </h3>
              )}
            </div>
          </div>
        </div>
      )
    }

    return new ImageResponse(<OgImageTemplate />, {
      width: 1200,
      height: 630,
      fonts: [
        {
          name: 'Grenze',
          data: fontRegularData,
          style: 'normal',
          weight: 400,
        },
        {
          name: 'Bahiana',
          data: fontCondensedData,
          style: 'normal',
          weight: 400,
        },
      ],
    })
  } catch (e: any) {
    console.log(`${e.message}`)
    return new Response(`Failed to generate the og image`, {
      status: 500,
    })
  }
}
